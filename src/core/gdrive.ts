import { parseSyncState, type SyncState } from './syncState'

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
export const DRIVE_ORIGIN = 'https://www.googleapis.com'
export const DRIVE_STATE_NAME = 'promptab-state.json'
export const DRIVE_ASSET_PREFIX = 'promptab-asset-'
const MAX_STATE_BYTES = 8 * 1024 * 1024
const MAX_ASSET_BYTES = 40 * 1024 * 1024
const TIMEOUT_MS = 15_000
const WATCH_COOLDOWN_MS = 30_000
const LIST_FIELDS = 'files(id,name,mimeType,modifiedTime,createdTime,size),nextPageToken'

/** Supplies a Drive access token; `invalidate` drops one Google rejected so the next call fetches a fresh one. */
export type DriveAuth = { token(): Promise<string>; invalidate(token: string): Promise<void> }
type Fetch = (url: string, init: RequestInit) => Promise<Response>
type Events = { addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void }

/** The person has to sign in to Google again; silent token renewal failed or Google rejected the token twice. */
export class DriveAuthError extends Error { constructor() { super('Google Drive sign-in required'); this.name = 'DriveAuthError' } }

/** Read and write the synced state and its content-addressed assets in the hidden Drive app folder. */
export type DriveCloud = {
  readState(): Promise<SyncState | null>
  writeState(state: SyncState): Promise<void>
  /** Content hashes already stored by any device. */
  listAssets(): Promise<Set<string>>
  uploadAsset(id: string, blob: Blob): Promise<void>
  downloadAsset(id: string): Promise<Blob | undefined>
  removeAll(): Promise<void>
  /** Calls back when the cloud copy may have changed; returns an unsubscribe function. */
  watch?(onChange: () => void): () => void
  /** Sign-in or permission prompt needed before use. Call it straight from the click; false means the person declined. */
  connect?(): Promise<boolean>
  /** Forget this device's credentials when sync is turned off or the cloud copy is deleted. */
  disconnect?(): Promise<void>
}

type Options = {
  fetch?: Fetch
  /** Runs the browser sign-in; must start inside the click that enables sync. */
  connect?: () => Promise<boolean>
  disconnect?: () => Promise<void>
  /** Where to listen for "the person came back to this tab" and "the network is back". */
  events?: { document?: Events; window?: Events }
  now?: () => number
}

type DriveFile = { id: string; name?: string; mimeType?: string; modifiedTime?: string; createdTime?: string }

const encoder = new TextEncoder()
const hashPattern = /^[a-f0-9]{64}$/

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const timeOf = (file: DriveFile) => {
  const time = Date.parse(file.modifiedTime ?? file.createdTime ?? '')
  return Number.isFinite(time) ? time : 0
}

/** The synced state and its assets in the user's hidden Drive app folder, readable only by this OAuth client. */
export function googleDriveCloud(auth: DriveAuth, options: Options = {}): DriveCloud {
  const fetcher: Fetch = options.fetch ?? ((url, init) => fetch(url, init))
  const now = options.now ?? (() => Date.now())
  const call = async (url: string, init: RequestInit = {}, retry = true): Promise<Response> => {
    const token = await auth.token()
    const response = await fetcher(url, {
      ...init,
      headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${token}` },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status === 401) {
      await auth.invalidate(token)
      if (retry) return call(url, init, false)
      throw new DriveAuthError()
    }
    if (!response.ok && response.status !== 404) throw new Error(`Google Drive request failed (${response.status})`)
    return response
  }
  /** Every app-folder file this app owns, newest first within each name. */
  const listFiles = async (): Promise<DriveFile[]> => {
    const files: DriveFile[] = []
    let pageToken = ''
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', fields: LIST_FIELDS, pageSize: '1000' })
      if (pageToken) query.set('pageToken', pageToken)
      const response = await call(`${DRIVE_ORIGIN}/drive/v3/files?${query}`)
      if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
      const body = await response.json() as { files?: DriveFile[]; nextPageToken?: unknown }
      for (const file of body.files ?? []) if (typeof file?.id === 'string') files.push(file)
      pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : ''
    } while (pageToken)
    return files.sort((left, right) => timeOf(right) - timeOf(left))
  }
  const fileUrl = (id: string, upload = false) => `${DRIVE_ORIGIN}/${upload ? 'upload/' : ''}drive/v3/files/${encodeURIComponent(id)}`
  const assetName = (id: string) => `${DRIVE_ASSET_PREFIX}${id}`
  const assetFiles = (files: DriveFile[]) => files.filter(file => typeof file.name === 'string' && file.name.startsWith(DRIVE_ASSET_PREFIX) && hashPattern.test(file.name.slice(DRIVE_ASSET_PREFIX.length)))

  /** Create a file with its metadata, then fill it with media; avoids multipart bodies for binary data. */
  const createFile = async (name: string, mimeType: string, body: BodyInit) => {
    const metadata = JSON.stringify({ name, parents: ['appDataFolder'], mimeType })
    const response = await call(`${DRIVE_ORIGIN}/drive/v3/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: metadata })
    if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
    const { id } = await response.json() as { id?: unknown }
    if (typeof id !== 'string') throw new Error('Google Drive request failed (invalid id)')
    const upload = await call(`${fileUrl(id, true)}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': mimeType }, body })
    if (!upload.ok) throw new Error(`Google Drive request failed (${upload.status})`)
    return id
  }

  const cloud: DriveCloud = {
    async readState(): Promise<SyncState | null> {
      const files = await listFiles()
      const [newest] = files.filter(file => file.name === DRIVE_STATE_NAME)
      if (!newest) return null
      const response = await call(`${fileUrl(newest.id)}?alt=media`)
      if (response.status === 404) return null
      if (Number(response.headers.get('Content-Length')) > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
      const text = await response.text()
      if (encoder.encode(text).length > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
      let raw: unknown
      try { raw = JSON.parse(text) } catch { throw new Error('Invalid Google Drive sync data') }
      return parseSyncState(raw)
    },
    async writeState(state: SyncState) {
      const body = JSON.stringify(state)
      if (encoder.encode(body).length > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
      const files = await listFiles()
      const copies = files.filter(file => file.name === DRIVE_STATE_NAME)
      const [newest, ...stale] = copies
      if (newest) {
        const response = await call(`${fileUrl(newest.id, true)}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body })
        if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
      } else {
        await createFile(DRIVE_STATE_NAME, 'application/json', body)
      }
      // Concurrent first uploads can leave copies; the newest one now holds the merged state.
      for (const extra of stale) await call(fileUrl(extra.id), { method: 'DELETE' })
    },
    async listAssets() {
      const files = assetFiles(await listFiles())
      return new Set(files.map(file => file.name!.slice(DRIVE_ASSET_PREFIX.length)))
    },
    async uploadAsset(id: string, blob: Blob) {
      if (!hashPattern.test(id)) throw new Error('Invalid asset id')
      if (blob.size > MAX_ASSET_BYTES) throw new Error('Asset exceeds size limit')
      const files = await listFiles()
      const copies = files.filter(file => file.name === assetName(id))
      if (copies.length) {
        // Already stored by this or another device; remove only duplicates, never the winner.
        for (const extra of copies.slice(1)) await call(fileUrl(extra.id), { method: 'DELETE' })
        return
      }
      await createFile(assetName(id), blob.type || 'application/octet-stream', blob)
    },
    async downloadAsset(id: string): Promise<Blob | undefined> {
      if (!hashPattern.test(id)) throw new Error('Invalid asset id')
      const [file] = assetFiles(await listFiles()).filter(item => item.name === assetName(id))
      if (!file) return undefined
      const response = await call(`${fileUrl(file.id)}?alt=media`)
      if (response.status === 404) return undefined
      if (Number(response.headers.get('Content-Length')) > MAX_ASSET_BYTES) throw new Error('Asset exceeds size limit')
      const blob = await response.blob()
      if (blob.size > MAX_ASSET_BYTES) throw new Error('Asset exceeds size limit')
      if (await sha256(await blob.arrayBuffer()) !== id) throw new Error('Asset content does not match its id')
      return blob
    },
    async removeAll() {
      const files = await listFiles()
      for (const file of files) {
        if (file.name === DRIVE_STATE_NAME || file.name?.startsWith('promptab-')) await call(fileUrl(file.id), { method: 'DELETE' })
      }
    },
    connect: options.connect,
    disconnect: options.disconnect,
  }
  const { document: doc, window: win } = options.events ?? {}
  if (doc || win) {
    cloud.watch = onChange => {
      // Drive cannot push changes, so check when the person returns to the tab or the network comes back.
      let last = now()
      const check = () => {
        if (doc && (doc as Events & { visibilityState?: string }).visibilityState === 'hidden') return
        if (now() - last < WATCH_COOLDOWN_MS) return
        last = now()
        onChange()
      }
      doc?.addEventListener('visibilitychange', check)
      win?.addEventListener('online', check)
      return () => { doc?.removeEventListener('visibilitychange', check); win?.removeEventListener('online', check) }
    }
  }
  return cloud
}
