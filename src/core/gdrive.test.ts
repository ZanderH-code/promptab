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
  /** Split a multipart/related upload without decoding the binary part. */
  const multipart = (bytes: Uint8Array, contentType: string) => {
    const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1]
    if (!boundary) throw new Error('missing boundary')
    const latin = Array.from(bytes, byte => String.fromCharCode(byte)).join('')
    const first = latin.indexOf(`--${boundary}\r\n`)
    const metadataStart = latin.indexOf('\r\n\r\n', first) + 4
    const second = latin.indexOf(`\r\n--${boundary}\r\n`, metadataStart)
    const mediaStart = latin.indexOf('\r\n\r\n', second) + 4
    const end = latin.indexOf(`\r\n--${boundary}--`, mediaStart)
    if (first < 0 || second < 0 || end < 0) throw new Error('invalid multipart body')
    const metadata = JSON.parse(latin.slice(metadataStart, second)) as { name: string; mimeType: string }
    const media = bytes.slice(mediaStart, end)
    return { metadata, media }
  }
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    const { pathname, searchParams } = new URL(url)
    calls.push(`${method} ${pathname}`)
    if ((init.headers as Record<string, string>).Authorization !== 'Bearer good') return new Response('', { status: 401 })
    if (pathname === '/drive/v3/files' && method === 'GET') {
      expect(searchParams.get('spaces')).toBe('appDataFolder')
      return Response.json({ files: [...files.values()].map(file => ({ id: file.id, name: file.name, mimeType: file.mime, size: String(typeof file.body === 'string' ? new TextEncoder().encode(file.body).length : file.body.byteLength), modifiedTime: new Date(file.modified).toISOString(), createdTime: new Date(file.created).toISOString() })) })
    }
    if (pathname === '/upload/drive/v3/files' && method === 'POST') {
      expect(searchParams.get('uploadType')).toBe('multipart')
      const { metadata, media } = multipart(await bodyBytes(init.body), String((init.headers as Record<string, string>)['Content-Type']))
      const id = `f${++seq}`
      // One request, so the file never exists in an empty state.
      files.set(id, { id, name: metadata.name, mime: metadata.mimeType, body: media, created: seq, modified: seq })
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
    const size = typeof file.body === 'string' ? new TextEncoder().encode(file.body).length : file.body.byteLength
    return new Response(file.body as BodyInit, { headers: { 'Content-Type': file.mime, 'Content-Length': String(size) } })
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
    expect(drive.calls.filter(call => call.startsWith('PATCH'))).toHaveLength(1)
    // The create is one multipart upload, so a file never appears without its content.
    expect(drive.calls).toContain('POST /upload/drive/v3/files')
    expect(drive.calls.some(call => call === 'POST /drive/v3/files')).toBe(false)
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
    expect((await cloud.listAssets()).get(id)).toMatchObject({ size: 5 })
    const downloaded = await cloud.downloadAsset(id)
    expect(downloaded?.type).toBe('image/png')
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(body)
    expect(await cloud.downloadAsset('b'.repeat(64))).toBeUndefined()
    await expect(cloud.downloadAsset('nope')).rejects.toThrow('Invalid asset id')
  })

  it('accepts a listed copy so a sync upload or download does not list the folder again', async () => {
    const drive = fakeDrive()
    const body = new Uint8Array([4, 5, 6])
    const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), byte => byte.toString(16).padStart(2, '0')).join('')
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    await cloud.uploadAsset(id, new Blob([body], { type: 'image/png' }), [])
    const listed = (await cloud.listAssets()).get(id)!
    const before = drive.calls.filter(call => call === 'GET /drive/v3/files').length
    const downloaded = await cloud.downloadAsset(id, listed.files)
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(body)
    expect(drive.calls.filter(call => call === 'GET /drive/v3/files')).toHaveLength(before)
  })

  it('treats a corrupt asset copy as missing, removes it and returns undefined', async () => {
    const drive = fakeDrive()
    const id = 'c'.repeat(64)
    const corrupt = drive.add(`promptab-asset-${id}`, new Uint8Array([9, 9]), 'image/png')
    expect(await googleDriveCloud(auth(), { fetch: drive.fetch }).downloadAsset(id)).toBeUndefined()
    expect(drive.files.has(corrupt)).toBe(false)
  })

  it('skips a zero-byte copy when a valid copy of the same asset exists', async () => {
    const drive = fakeDrive()
    const body = new Uint8Array([1, 2, 3])
    const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), byte => byte.toString(16).padStart(2, '0')).join('')
    const valid = drive.add(`promptab-asset-${id}`, body, 'image/png')
    const empty = drive.add(`promptab-asset-${id}`, new Uint8Array(), 'image/png')
    drive.files.get(empty)!.modified = 99
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    expect((await cloud.listAssets()).get(id)).toMatchObject({ size: 3 })
    const downloaded = await cloud.downloadAsset(id)
    expect(new Uint8Array(await downloaded!.arrayBuffer())).toEqual(body)
    expect(drive.files.has(valid)).toBe(true)
  })

  it('replaces a size-mismatched asset copy instead of trusting its name', async () => {
    const drive = fakeDrive()
    const body = new Uint8Array([1, 2, 3, 4])
    const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), byte => byte.toString(16).padStart(2, '0')).join('')
    const truncated = drive.add(`promptab-asset-${id}`, new Uint8Array([1]), 'image/png')
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    await cloud.uploadAsset(id, new Blob([body], { type: 'image/png' }))
    expect(drive.files.has(truncated)).toBe(false)
    expect((await cloud.listAssets()).get(id)).toMatchObject({ size: 4, files: [expect.objectContaining({ size: 4 })] })
  })

  it('reads a valid state copy when the newest file is empty or corrupt', async () => {
    const drive = fakeDrive()
    const valid = drive.add('promptab-state.json', JSON.stringify(await state()))
    drive.files.get(valid)!.modified = 1
    const empty = drive.add('promptab-state.json', '')
    drive.files.get(empty)!.modified = 2
    const corrupt = drive.add('promptab-state.json', '{"kind":')
    drive.files.get(corrupt)!.modified = 3
    expect((await googleDriveCloud(auth(), { fetch: drive.fetch }).readState())?.profiles.main).toBeDefined()
  })

  it('treats a state file with no content as an empty cloud', async () => {
    const drive = fakeDrive()
    drive.add('promptab-state.json', '')
    expect(await googleDriveCloud(auth(), { fetch: drive.fetch }).readState()).toBeNull()
  })

  it('throws instead of reporting an empty cloud when a non-empty copy cannot be read', async () => {
    for (const body of ['{"kind":', JSON.stringify({ ...(await state()), version: 999 })]) {
      const drive = fakeDrive()
      drive.add('promptab-state.json', body)
      await expect(googleDriveCloud(auth(), { fetch: drive.fetch }).readState()).rejects.toThrow()
      // Never report "empty": a caller would then back up over the unreadable copy.
      expect(drive.calls.some(call => call.startsWith('POST') || call.startsWith('PATCH'))).toBe(false)
    }
  })

  it('keeps the old asset copies until the replacement upload has succeeded', async () => {
    const drive = fakeDrive()
    const body = new Uint8Array([1, 2, 3, 4])
    const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)), byte => byte.toString(16).padStart(2, '0')).join('')
    const truncated = drive.add(`promptab-asset-${id}`, new Uint8Array([1]), 'image/png')
    const passthrough = drive.fetch.getMockImplementation()!
    drive.fetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.includes('/upload/') && init.method === 'POST') return new Response('', { status: 500 })
      return passthrough(url, init)
    })
    await expect(googleDriveCloud(auth(), { fetch: drive.fetch }).uploadAsset(id, new Blob([body], { type: 'image/png' }))).rejects.toThrow()
    // The replacement failed, so the old copy must still be there; a later download can remove it by hash check.
    expect(drive.files.has(truncated)).toBe(true)
  })

  it('gives a large state read and write the transfer timeout instead of the metadata timeout', async () => {
    const drive = fakeDrive()
    const big = await state()
    big.profiles.main.sections.custom.value = { css: 'x'.repeat(2_000_000), cssEnabled: false, variables: [], values: {} }
    const cloud = googleDriveCloud(auth(), { fetch: drive.fetch })
    await cloud.writeState(big)
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    try {
      await cloud.writeState(big)
      expect(Math.max(...timeout.mock.calls.map(([ms]) => ms as number))).toBeGreaterThan(60_000)
      timeout.mockClear()
      await cloud.readState()
      expect(Math.max(...timeout.mock.calls.map(([ms]) => ms as number))).toBeGreaterThan(60_000)
    } finally { timeout.mockRestore() }
  })

  it('deletes the state, assets and the old browser-sync file, but nothing else', async () => {
    const drive = fakeDrive()
    drive.add('promptab-state.json', '{}')
    drive.add(`promptab-asset-${'d'.repeat(64)}`, new Uint8Array([1]))
    drive.add('promptab-sync.json', '{}')
    drive.add('someone-elses-file', '{}')
    const bound = { token: vi.fn(async (_account?: string) => 'good'), invalidate: vi.fn(async () => {}) }
    await googleDriveCloud(bound, { fetch: drive.fetch }).removeAll('user-1')
    expect([...drive.files.values()].map(file => file.name)).toEqual(['someone-elses-file'])
    // Every listing and delete asks for a token issued to the account being erased.
    expect(bound.token.mock.calls.every(([account]) => account === 'user-1')).toBe(true)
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

  it('checks again on return, on window focus and periodically while visible, at most every 30 seconds', () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    const win = new EventTarget()
    let time = 0
    let tick = () => {}
    const timers = { setInterval: vi.fn((fn: () => void) => { tick = fn; return 1 }), clearInterval: vi.fn() }
    const cloud = googleDriveCloud(auth(), { fetch: fakeDrive().fetch, events: { document: doc, window: win }, now: () => time, timers })
    const onChange = vi.fn()
    const stop = cloud.watch!(onChange)
    time = 10_000; doc.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).not.toHaveBeenCalled()
    time = 31_000; doc.dispatchEvent(new Event('visibilitychange'))
    expect(onChange).toHaveBeenCalledTimes(1)
    time = 62_000; win.dispatchEvent(new Event('focus'))
    expect(onChange).toHaveBeenCalledTimes(2)
    // An open page that stays visible still follows other devices.
    time = 93_000; tick()
    expect(onChange).toHaveBeenCalledTimes(3)
    doc.visibilityState = 'hidden'
    time = 124_000; tick()
    expect(onChange).toHaveBeenCalledTimes(3)
    stop()
    expect(timers.clearInterval).toHaveBeenCalledWith(1)
    doc.visibilityState = 'visible'
    time = 200_000; doc.dispatchEvent(new Event('visibilitychange')); win.dispatchEvent(new Event('focus'))
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('downloads the state again only after another device changed it', async () => {
    const drive = fakeDrive()
    const here = googleDriveCloud(auth(), { fetch: drive.fetch })
    const other = googleDriveCloud(auth(), { fetch: drive.fetch })
    await other.writeState(await state())
    const downloads = () => drive.calls.filter(call => /^GET \/drive\/v3\/files\/./.test(call)).length
    const seen = await here.readState()
    expect(downloads()).toBe(1)
    // A caller may edit what it was given without changing the next read.
    seen!.profiles.main.sections.theme.value = 'edited'
    expect((await here.readState())?.profiles.main.sections.theme.value).not.toBe('edited')
    expect(downloads()).toBe(1)
    const changed = await state()
    changed.profiles.main.sections.theme.value = { ...(changed.profiles.main.sections.theme.value as object), mode: 'light' }
    await other.writeState(changed)
    expect((await here.readState())?.profiles.main.sections.theme.value).toMatchObject({ mode: 'light' })
    expect(downloads()).toBe(2)
  })
})
