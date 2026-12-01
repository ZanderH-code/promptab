import { describe, expect, it, vi } from 'vitest'
import { defaultProfile } from '../features/settings/sectionDefaults'
import { DriveAuthError, googleDriveCloud } from './gdrive'
import { stateFromProfiles } from './syncState'

type FakeFile = { id: string; name: string; mime: string; body: string | Uint8Array; created: number; modified: number }

/** jsdom's Blob has neither arrayBuffer nor text, so read it the way older browsers do. */
const blobBytes = (blob: Blob) => new Promise<Uint8Array>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
  reader.onerror = () => reject(reader.error)
  reader.readAsArrayBuffer(blob)
})

async function bodyBytes(body: BodyInit | null | undefined): Promise<Uint8Array> {
  if (body == null) return new Uint8Array()
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  return blobBytes(body as Blob)
}

/** In-memory Drive appDataFolder speaking the REST calls the backend uses. */
function fakeDrive() {
  const files = new Map<string, FakeFile>()
  let seq = 0
  const calls: string[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    const { pathname, searchParams } = new URL(url)
    calls.push(`${method} ${pathname}`)
    if ((init.headers as Record<string, string>).Authorization !== 'Bearer good') return new Response('', { status: 401 })
    if (pathname === '/drive/v3/files' && method === 'GET') {
      expect(searchParams.get('spaces')).toBe('appDataFolder')
      return Response.json({ files: [...files.values()].map(file => ({ id: file.id, name: file.name, mimeType: file.mime, modifiedTime: new Date(file.modified).toISOString(), createdTime: new Date(file.created).toISOString() })) })
    }
    if (pathname === '/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(String(init.body)) as { name: string; mimeType: string }
      const id = `f${++seq}`
      files.set(id, { id, name: metadata.name, mime: metadata.mimeType, body: '', created: seq, modified: seq })
      return Response.json({ id })
    }
    const id = decodeURIComponent(pathname.split('/').pop()!)!
    const file = files.get(id)
    if (!file) return new Response('', { status: 404 })
    if (method === 'PATCH') {
      file.body = await bodyBytes(init.body)
      file.modified = ++seq
      return Response.json({ id })
    }
    if (method === 'DELETE') { files.delete(id); return new Response(null, { status: 204 }) }
    return new Response(file.body as BodyInit, { headers: { 'Content-Type': file.mime } })
  })
  return {
    files, calls, fetch,
    add(name: string, body: string | Uint8Array, mime = 'application/json') {
      const id = `f${++seq}`
      files.set(id, { id, name, mime, body, created: seq, modified: seq })
      return id
    },
  }
}

const auth = (token = 'good') => ({ token: vi.fn(async () => token), invalidate: vi.fn(async () => {}) })
const profile = async () => { const value = structuredClone(await defaultProfile('en')); value.meta.id = 'main'; value.meta.name = 'main'; value.meta.updatedAt = '2026-01-01T00:00:00.000Z'; return value }
const state = async () => stateFromProfiles([await profile()], [], Date.parse('2026-01-01T00:00:00.000Z'))

describe('Google Drive cloud', () => {
  it('creates one app-folder state file, then updates it in place and reads it back', async () => {
    const drive = fakeDrive()
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    expect(await cloud.readState()).toBeNull()
    const first = await state()
    await cloud.writeState(first)
    first.profiles.main.sections.theme.value = { ...(first.profiles.main.sections.theme.value as object), mode: 'light' }
    await cloud.writeState(first)
    expect(drive.files.size).toBe(1)
    expect((await cloud.readState())?.profiles.main.sections.theme.value).toMatchObject({ mode: 'light' })
    expect(drive.calls.filter(call => call.startsWith('POST'))).toHaveLength(1)
    expect(drive.calls.filter(call => call.startsWith('PATCH'))).toHaveLength(2)
    // Hardened requests: no cookies, no cache, no redirects, always a timeout.
    expect(drive.fetch.mock.calls[0][1]).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' })
    expect(drive.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it('reads the newest duplicate state and removes the strays only after a successful write', async () => {
    const drive = fakeDrive()
    const oldest = drive.add('promptab-state.json', 'not json')
    const newest = drive.add('promptab-state.json', JSON.stringify(await state()), 'application/json')
    const stale = drive.files.get(oldest)!
    stale.modified = 1
    drive.files.get(newest)!.modified = 2
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    expect((await cloud.readState())?.profiles.main).toBeDefined()
    await cloud.writeState(await state())
    expect([...drive.files.keys()]).toEqual([newest])
  })

  it('uploads each content-addressed asset once and downloads it back with a hash check', async () => {
    const drive = fakeDrive()
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    const body = new Uint8Array([1, 2, 3, 4, 5])
    const digest = await crypto.subtle.digest('SHA-256', body)
    const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    await cloud.uploadAsset(id, new Blob([body], { type: 'image/png' }))
    await cloud.uploadAsset(id, new Blob([body], { type: 'image/png' }))
    expect(drive.files.size).toBe(1)
    expect(await cloud.listAssets()).toEqual(new Set([id]))
    const downloaded = await cloud.downloadAsset(id)
    expect(downloaded?.type).toBe('image/png')
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(body)
    expect(await cloud.downloadAsset('b'.repeat(64))).toBeUndefined()
    await expect(cloud.downloadAsset('nope')).rejects.toThrow('Invalid asset id')
  })

  it('refuses a downloaded asset whose bytes do not match its id', async () => {
    const drive = fakeDrive()
    const id = 'c'.repeat(64)
    drive.add(`promptab-asset-${id}`, new Uint8Array([9, 9]), 'image/png')
    await expect(googleDriveCloud(auth(), { fetch: drive.fetch }).downloadAsset(id)).rejects.toThrow('does not match')
  })

  it('deletes the state, assets and the old browser-sync file, but nothing else', async () => {
    const drive = fakeDrive()
    drive.add('promptab-state.json', '{}')
    drive.add(`promptab-asset-${'d'.repeat(64)}`, new Uint8Array([1]))
    drive.add('promptab-sync.json', '{}')
    drive.add('someone-elses-file', '{}')
    await googleDriveCloud(auth(), { fetch: drive.fetch }).removeAll()
    expect([...drive.files.values()].map(file => file.name)).toEqual(['someone-elses-file'])
  })

  it('renews a rejected token once, then asks the person to sign in', async () => {
    const drive = fakeDrive()
    let token = 'stale'
    const renewing = { token: vi.fn(async () => token), invalidate: vi.fn(async () => { token = 'good' }) }
    expect(await googleDriveCloud(renewing, { fetch: drive.fetch }).readState()).toBeNull()
    expect(renewing.invalidate).toHaveBeenCalledWith('stale')

    const rejected = auth('revoked')
    await expect(googleDriveCloud(rejected, { fetch: drive.fetch }).readState()).rejects.toBeInstanceOf(DriveAuthError)
    expect(rejected.invalidate).toHaveBeenCalledTimes(2)
  })

  it('checks again when the tab becomes visible, at most every 30 seconds', () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    let time = 0
    const cloud = googleDriveCloud(auth(), { fetch: fakeDrive().fetch, events: { document: doc }, now: () => time })
    const onChange = vi.fn()
    const stop = cloud.watch!(onChange)
    time = 10_000; doc.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).not.toHaveBeenCalled()
    time = 31_000; doc.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).toHaveBeenCalledTimes(1)
    stop()
    time = 90_000; doc.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
