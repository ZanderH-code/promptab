import { parseSyncState, stateIsEmpty, type SyncState } from './syncState'
import { MAX_WALLPAPER_VIDEO_BYTES } from './video'

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
export const DRIVE_ORIGIN = 'https://www.googleapis.com'
export const DRIVE_STATE_NAME = 'promptab-state.json'
export const DRIVE_ASSET_PREFIX = 'promptab-asset-'
const MAX_STATE_BYTES = 8 * 1024 * 1024
/** Wallpaper videos are the largest asset the app accepts, so one Drive asset can hold one. */
const MAX_ASSET_BYTES = MAX_WALLPAPER_VIDEO_BYTES
const TIMEOUT_MS = 15_000
const MIN_TRANSFER_TIMEOUT_MS = 60_000
const WATCH_COOLDOWN_MS = 30_000
/** How often a visible page re-checks Drive, so an open tab picks up another device's edits without a reload. */
const WATCH_POLL_MS = 30_000
const LIST_FIELDS = 'files(id,name,mimeType,modifiedTime,createdTime,size),nextPageToken'

/**
 * Supplies a Drive access token; `invalidate` drops one Google rejected so the next call fetches a fresh one.
 * With `account`, the token must have been issued for exactly that Google account, or `token` throws.
 */
export type DriveAuth = { token(account?: string): Promise<string>; invalidate(token: string): Promise<void> }
type Fetch = (url: string, init: RequestInit) => Promise<Response>
type Events = { addEventListener(type: string, fn: () => void): void; removeEventListener(type: string, fn: () => void): void }

/** The person has to sign in to Google again; silent token renewal failed or Google rejected the token twice. */
export class DriveAuthError extends Error { constructor() { super('Google Drive sign-in required'); this.name = 'DriveAuthError' } }

/** One content-addressed asset in the cloud: the largest copy's size and every stored copy. */
export type CloudAsset = { size: number; files: { id: string; size: number }[] }

/** Read and write the synced state and its content-addressed assets in the hidden Drive app folder. */
export type DriveCloud = {
  readState(): Promise<SyncState | null>
  writeState(state: SyncState): Promise<void>
  /** Content hashes already stored by any device, with every copy's size, from one folder listing. */
  listAssets(): Promise<Map<string, CloudAsset>>
  /** `replace` names copies the caller already listed as unusable, so no second folder listing is needed. */
  uploadAsset(id: string, blob: Blob, replace?: string[]): Promise<void>
  /** `files` are copies from `listAssets`; download tries them without listing the folder again. */
  downloadAsset(id: string, files?: CloudAsset['files']): Promise<Blob | undefined>
  /** Erase this app's files in `account`'s Drive only; every request is refused under any other account. */
  removeAll(account: string): Promise<void>
  /** Calls back when the cloud copy may have changed; returns an unsubscribe function. */
  watch?(onChange: () => void): () => void
  /**
   * Sign-in or permission prompt needed before use. Call it straight from the click; false means the person declined.
   * `intent` rides inside the sign-in flow when the page leaves for Google. A popup sign-in resolves to the Google
   * account the person picked, so the caller never has to re-read shared storage another tab may have changed.
   */
  connect?(intent?: 'delete' | 'enable', account?: string): Promise<boolean | string>
  /** Forget this device's credentials when sync is turned off or the cloud copy is deleted. */
  disconnect?(): Promise<void>
}

type Options = {
  fetch?: Fetch
  /** Runs the browser sign-in; must start inside the click that enables sync. */
  /** `account`, when given, is the only Google account the sign-in may return. */
  connect?: (intent?: 'delete' | 'enable', account?: string) => Promise<boolean | string>
  disconnect?: () => Promise<void>
  /** Where to listen for "the person came back to this tab" and "the network is back". */
  events?: { document?: Events; window?: Events }
  now?: () => number
  /** Injectable for tests; defaults to the global timers. */
  timers?: { setInterval(fn: () => void, ms: number): unknown; clearInterval(handle: unknown): void }
}

type DriveFile = { id: string; name?: string; mimeType?: string; modifiedTime?: string; createdTime?: string; size?: string }

const encoder = new TextEncoder()
const hashPattern = /^[a-f0-9]{64}$/
const sizeOf = (file: DriveFile) => Number(file.size) || 0
/** Large assets take longer than a metadata request; allow a minute plus roughly a second per megabyte. */
const transferTimeout = (bytes: number) => MIN_TRANSFER_TIMEOUT_MS + Math.ceil(bytes / 1_000_000) * 1_000

async function sha256(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** jsdom's Blob has no arrayBuffer(); read it the way older browser versions do. */
function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then(bytes => new Uint8Array(bytes))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

const timeOf = (file: DriveFile) => {
  const time = Date.parse(file.modifiedTime ?? file.createdTime ?? '')
  return Number.isFinite(time) ? time : 0
}

/** The synced state and its assets in the user's hidden Drive app folder, readable only by this OAuth client. */
export function googleDriveCloud(auth: DriveAuth, options: Options = {}): DriveCloud {
  const fetcher: Fetch = options.fetch ?? ((url, init) => fetch(url, init))
  const now = options.now ?? (() => Date.now())
  const call = async (url: string, init: RequestInit = {}, retry = true, timeout = TIMEOUT_MS, account?: string): Promise<Response> => {
    const token = await auth.token(account)
    const response = await fetcher(url, {
      ...init,
      headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${token}` },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
    })
    if (response.status === 401) {
      await auth.invalidate(token)
      if (retry) return call(url, init, false, timeout, account)
      throw new DriveAuthError()
    }
    if (!response.ok && response.status !== 404) throw new Error(`Google Drive request failed (${response.status})`)
    return response
  }
  /** Every app-folder file this app owns, newest first within each name. */
  const listFiles = async (account?: string): Promise<DriveFile[]> => {
    const files: DriveFile[] = []
    let pageToken = ''
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', fields: LIST_FIELDS, pageSize: '1000' })
      if (pageToken) query.set('pageToken', pageToken)
      const response = await call(`${DRIVE_ORIGIN}/drive/v3/files?${query}`, {}, true, TIMEOUT_MS, account)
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

  /**
   * Create a file with its metadata and body in one multipart request. A metadata-only create would leave
   * a zero-byte copy visible if the second request failed, which another device would read as empty data.
   */
  const createFile = async (name: string, mimeType: string, body: Blob | string) => {
    const bytes = typeof body === 'string' ? encoder.encode(body) : await blobBytes(body)
    // A fresh ArrayBuffer keeps the BlobPart type independent of the view's backing store.
    const media = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const boundary = `promptab-${crypto.randomUUID()}`
    const metadata = JSON.stringify({ name, parents: ['appDataFolder'], mimeType })
    const payload = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      media,
      `\r\n--${boundary}--`,
    ], { type: `multipart/related; boundary=${boundary}` })
    const response = await call(`${DRIVE_ORIGIN}/upload/drive/v3/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': payload.type }, body: payload }, true, transferTimeout(media.byteLength))
    if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
    const { id } = await response.json() as { id?: unknown }
    if (typeof id !== 'string') throw new Error('Google Drive request failed (invalid id)')
    return id
  }

  /** The last state downloaded, keyed by the Drive file version it came from. */
  let lastRead: { key: string; state: SyncState } | null = null
  const versionOf = (file: DriveFile) => `${file.id}\n${file.modifiedTime ?? ''}\n${file.size ?? ''}`

  const cloud: DriveCloud = {
    async readState(): Promise<SyncState | null> {
      const copies = (await listFiles()).filter(file => file.name === DRIVE_STATE_NAME)
      let sawContent = false
      for (const copy of copies) {
        // A visible page polls Drive; an unchanged newest copy is answered from the last download.
        if (copy.modifiedTime && lastRead?.key === versionOf(copy)) return structuredClone(lastRead.state)
        const response = await call(`${fileUrl(copy.id)}?alt=media`, {}, true, transferTimeout(sizeOf(copy)))
        if (response.status === 404) continue
        if (Number(response.headers.get('Content-Length')) > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
        const text = await response.text()
        if (!text.trim()) continue
        sawContent = true
        if (encoder.encode(text).length > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
        try {
          const state = parseSyncState(JSON.parse(text))
          // A state with neither profiles nor themes carries no data; treat it like an empty cloud.
          if (stateIsEmpty(state)) return null
          lastRead = copy.modifiedTime ? { key: versionOf(copy), state: structuredClone(state) } : null
          return state
        } catch { /* An interrupted upload can leave a partial copy; try the next one. */ }
      }
      // An empty cloud is null, but a non-empty copy that cannot be read must fail loudly: reporting null
      // would let the caller back up over data it could not understand.
      if (sawContent) throw new Error('Could not read Google Drive sync data')
      return null
    },
    async writeState(state: SyncState) {
      lastRead = null
      const body = JSON.stringify(state)
      const bytes = encoder.encode(body).length
      if (bytes > MAX_STATE_BYTES) throw new Error('Sync quota exceeded')
      const files = await listFiles()
      const copies = files.filter(file => file.name === DRIVE_STATE_NAME)
      const [newest, ...stale] = copies
      if (newest) {
        const response = await call(`${fileUrl(newest.id, true)}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body }, true, transferTimeout(bytes))
        if (!response.ok) throw new Error(`Google Drive request failed (${response.status})`)
      } else {
        await createFile(DRIVE_STATE_NAME, 'application/json', body)
      }
      // Concurrent first uploads can leave copies; the newest one now holds the merged state.
      for (const extra of stale) await call(fileUrl(extra.id), { method: 'DELETE' })
    },
    async listAssets() {
      const assets = new Map<string, CloudAsset>()
      for (const file of assetFiles(await listFiles())) {
        const id = file.name!.slice(DRIVE_ASSET_PREFIX.length)
        const size = sizeOf(file)
        const asset = assets.get(id) ?? { size: 0, files: [] }
        asset.files.push({ id: file.id, size })
        asset.size = Math.max(asset.size, size)
        assets.set(id, asset)
      }
      return assets
    },
    async uploadAsset(id: string, blob: Blob, replace?: string[]) {
      if (!hashPattern.test(id)) throw new Error('Invalid asset id')
      if (blob.size > MAX_ASSET_BYTES) throw new Error('Asset exceeds size limit')
      let stale = replace
      if (!stale) {
        // Called outside a sync: one listing finds a valid copy and any duplicates to clean up.
        const copies = assetFiles(await listFiles()).filter(file => file.name === assetName(id))
        const winner = copies.find(file => sizeOf(file) === blob.size)
        if (winner) {
          for (const copy of copies) if (copy !== winner) await call(fileUrl(copy.id), { method: 'DELETE' })
          return
        }
        stale = copies.map(copy => copy.id)
      }
      // Zero-byte or truncated copies cannot be that asset; replace them rather than trusting the name.
      // Upload the valid copy first so a failed upload never leaves the asset without a usable file.
      await createFile(assetName(id), blob.type || 'application/octet-stream', blob)
      for (const fileId of stale) await call(fileUrl(fileId), { method: 'DELETE' })
    },
    async downloadAsset(id: string, files?: CloudAsset['files']): Promise<Blob | undefined> {
      if (!hashPattern.test(id)) throw new Error('Invalid asset id')
      const copies = files ?? assetFiles(await listFiles()).filter(item => item.name === assetName(id)).map(file => ({ id: file.id, size: sizeOf(file) }))
      for (const file of copies) {
        if (file.size === 0) continue
        const response = await call(`${fileUrl(file.id)}?alt=media`, {}, true, transferTimeout(file.size))
        if (response.status === 404) continue
        if (Number(response.headers.get('Content-Length')) > MAX_ASSET_BYTES) throw new Error('Asset exceeds size limit')
        const blob = await response.blob()
        if (blob.size === 0 || blob.size > MAX_ASSET_BYTES) continue
        if (await sha256(await blobBytes(blob) as BufferSource) !== id) {
          // A corrupt copy would otherwise shadow a good one and be listed as present forever.
          await call(fileUrl(file.id), { method: 'DELETE' })
          continue
        }
        return blob
      }
      return undefined
    },
    async removeAll(account: string) {
      lastRead = null
      const files = await listFiles(account)
      for (const file of files) {
        if (file.name === DRIVE_STATE_NAME || file.name?.startsWith('promptab-')) await call(fileUrl(file.id), { method: 'DELETE' }, true, TIMEOUT_MS, account)
      }
    },
    connect: options.connect,
    disconnect: options.disconnect,
  }
  const { document: doc, window: win } = options.events ?? {}
  if (doc || win) {
    cloud.watch = onChange => {
      // Drive cannot push changes, so check when the person returns to the tab or window, when the network
      // comes back, and periodically while the page stays visible, so an open page follows other devices.
      let last = now()
      const check = () => {
        if (doc && (doc as Events & { visibilityState?: string }).visibilityState === 'hidden') return
        if (now() - last < WATCH_COOLDOWN_MS) return
        last = now()
        onChange()
      }
      const timers = options.timers ?? { setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>) }
      const poll = timers.setInterval(check, WATCH_POLL_MS)
      doc?.addEventListener('visibilitychange', check)
      win?.addEventListener('online', check)
      win?.addEventListener('focus', check)
      return () => {
        timers.clearInterval(poll)
        doc?.removeEventListener('visibilitychange', check)
        win?.removeEventListener('online', check)
        win?.removeEventListener('focus', check)
      }
    }
  }
  return cloud
}
