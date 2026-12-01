import { test, expect, type Page, type Route } from '@playwright/test'
import { openTab } from './helpers'

/**
 * Two browsers (separate contexts) sharing one Google Drive app folder. Google sign-in and the Drive REST API are
 * faked: chrome.identity returns a token redirect, and page.route answers www.googleapis.com from memory.
 * Needs a build with VITE_GOOGLE_DRIVE_CLIENT_ID (playwright.config.ts sets a test one).
 */
type DriveFile = { id: string; name: string; mime: string; body: Buffer; modified: number }

function fakeDrive() {
  const files: DriveFile[] = []
  let seq = 0
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' }
  /** Split a multipart/related upload into its JSON metadata and raw media bytes. */
  const multipart = (body: Buffer, contentType: string) => {
    const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1]
    if (!boundary) throw new Error('missing boundary')
    const text = body.toString('latin1')
    const first = text.indexOf(`--${boundary}\r\n`)
    const metadataStart = text.indexOf('\r\n\r\n', first) + 4
    const second = text.indexOf(`\r\n--${boundary}\r\n`, metadataStart)
    const mediaStart = text.indexOf('\r\n\r\n', second) + 4
    const end = text.indexOf(`\r\n--${boundary}--`, mediaStart)
    if (first < 0 || second < 0 || end < 0) throw new Error('invalid multipart body')
    return {
      metadata: JSON.parse(text.slice(metadataStart, second)) as { name: string; mimeType: string },
      media: Buffer.from(text.slice(mediaStart, end), 'latin1'),
    }
  }
  const handle = async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (request.headers().authorization !== 'Bearer drive-token') return route.fulfill({ status: 401, headers: cors, body: '' })
    if (url.pathname === '/drive/v3/files' && request.method() === 'GET') {
      expect(url.searchParams.get('spaces')).toBe('appDataFolder')
      return route.fulfill({ headers: cors, json: { files: files.map(file => ({ id: file.id, name: file.name, mimeType: file.mime, size: String(file.body.length), modifiedTime: new Date(file.modified).toISOString() })) } })
    }
    if (url.pathname === '/upload/drive/v3/files' && request.method() === 'POST') {
      expect(url.searchParams.get('uploadType')).toBe('multipart')
      const { metadata, media } = multipart(request.postDataBuffer() ?? Buffer.alloc(0), request.headers()['content-type'] ?? '')
      const file: DriveFile = { id: `file-${++seq}`, name: metadata.name, mime: metadata.mimeType, body: media, modified: ++seq }
      files.push(file)
      return route.fulfill({ headers: cors, json: { id: file.id } })
    }
    const id = decodeURIComponent(url.pathname.split('/').pop()!)
    const file = files.find(item => item.id === id)
    if (!file) return route.fulfill({ status: 404, headers: cors, body: '' })
    if (request.method() === 'PATCH') {
      file.body = request.postDataBuffer() ?? Buffer.alloc(0)
      file.modified = ++seq
      return route.fulfill({ headers: cors, json: { id: file.id } })
    }
    if (request.method() === 'DELETE') { files.splice(files.indexOf(file), 1); return route.fulfill({ status: 204, headers: cors }) }
    return route.fulfill({ headers: { ...cors, 'content-type': file.mime }, body: file.body })
  }
  const state = () => files.find(file => file.name === 'promptab-state.json')
  return { files, handle, state }
}

/** An extension-like page: storage areas, permissions and identity. */
async function installExtensionMock(page: Page) {
  await page.addInitScript(() => {
    const area = (data: Record<string, unknown>) => ({
      async get(keys: string[] | string | null) {
        if (keys === null) return { ...data }
        const list = Array.isArray(keys) ? keys : [keys]
        return Object.fromEntries(list.filter(key => Object.hasOwn(data, key)).map(key => [key, structuredClone(data[key])]))
      },
      async set(items: Record<string, unknown>) { Object.assign(data, structuredClone(items)) },
      async remove(keys: string[] | string) { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key] },
    })
    const listeners = new Set<(changes: Record<string, unknown>, area: string) => void>()
    const launches: { url: string; interactive: boolean }[] = []
    Object.defineProperty(window, 'chrome', { configurable: true, value: {
      storage: {
        local: area({ settings: { language: 'en' } }), sync: area({}), session: area({}),
        onChanged: { addListener: (fn: never) => listeners.add(fn), removeListener: (fn: never) => listeners.delete(fn) },
      },
      permissions: { request: async (details: unknown) => { (window as unknown as { __permissionRequests: unknown[] }).__permissionRequests.push(details); return true } },
      identity: {
        getRedirectURL: () => 'https://fake-extension-id.chromiumapp.org/',
        async launchWebAuthFlow(details: { url: string; interactive: boolean }) {
          launches.push(details)
          const url = new URL(details.url)
          const claims = btoa(JSON.stringify({ iss: 'https://accounts.google.com', aud: url.searchParams.get('client_id'), sub: 'google-user-1', nonce: url.searchParams.get('nonce') })).replace(/=+$/, '')
          const fragment = new URLSearchParams({ access_token: 'drive-token', expires_in: '3600', token_type: 'Bearer', scope: url.searchParams.get('scope')!, state: url.searchParams.get('state')!, id_token: `e30.${claims}.sig` })
          return `https://fake-extension-id.chromiumapp.org/#${fragment}`
        },
      },
    } })
    Object.assign(window, { __permissionRequests: [], __launches: launches })
  })
}

const accent = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent').trim().toLowerCase())

async function openSync(page: Page) {
  await page.goto('/')
  await expect(page.locator('.mnt-clock')).toBeVisible()
  await page.locator('.settings-button').click()
  await openTab(page, 'data')
}

test('Google Drive sync backs up, restores on another browser, and deletes the cloud copy', async ({ browser }) => {
  const drive = fakeDrive()
  const first = await browser.newContext()
  const second = await browser.newContext()
  for (const context of [first, second]) await context.route('https://www.googleapis.com/**', drive.handle)

  const a = await first.newPage()
  await installExtensionMock(a)
  await openSync(a)
  await a.getByRole('button', { name: 'Sign in with Google' }).click()
  // An empty cloud folder backs up automatically, with no second question.
  await expect(a.getByRole('status').filter({ hasText: 'Synced with Google Drive.' })).toBeVisible()
  // The click asked for the Drive host, then opened Google's sign-in for the account ID and the app folder only.
  expect(await a.evaluate(() => (window as unknown as { __permissionRequests: unknown[] }).__permissionRequests)).toEqual([{ origins: ['https://www.googleapis.com/*'] }])
  const [launch] = await a.evaluate(() => (window as unknown as { __launches: { url: string; interactive: boolean }[] }).__launches)
  expect(launch.interactive).toBe(true)
  expect(new URL(launch.url).searchParams.get('scope')).toBe('openid https://www.googleapis.com/auth/drive.appdata')
  expect(drive.files).toHaveLength(1)
  const uploaded = JSON.parse(drive.state()!.body.toString())
  expect(uploaded.kind).toBe('mnt.sync-state')
  const [profileId] = Object.keys(uploaded.profiles) as string[]
  expect(profileId).toBeDefined()
  // The token lives in memory-only session storage, never in local storage that backups read.
  expect(await a.evaluate(async () => JSON.stringify(await (window.chrome as unknown as { storage: { local: { get(k: null): Promise<unknown> } } }).storage.local.get(null)))).not.toContain('drive-token')

  // Another device edits the cloud copy while this browser is away.
  uploaded.profiles[profileId].sections.theme.value.color.accent = '#123456'
  uploaded.profiles[profileId].sections.theme.at = Date.now() + 60_000
  uploaded.updatedAt = new Date(uploaded.profiles[profileId].sections.theme.at).toISOString()
  drive.state()!.body = Buffer.from(JSON.stringify(uploaded))

  const b = await second.newPage()
  await installExtensionMock(b)
  await openSync(b)
  await b.getByRole('button', { name: 'Sign in with Google' }).click()
  // An existing Drive copy offers exactly two choices with a preview; nothing is overwritten silently.
  await expect(b.getByText('This device: 1 profile(s)')).toBeVisible()
  await expect(b.getByText(/Google Drive: 1 profile\(s\), updated /)).toBeVisible()
  // The first-run screen can be dismissed, not only answered with restore or backup.
  await expect(b.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await b.getByRole('button', { name: 'Restore from cloud' }).click()
  await b.getByRole('alertdialog').getByRole('button', { name: 'Restore from cloud' }).click()
  await expect(b.getByRole('status').filter({ hasText: 'Changes from Google Drive were applied. You can undo this.' })).toBeVisible()
  await expect.poll(() => accent(b)).toBe('#123456')
  expect(drive.files).toHaveLength(1)

  // Deleting the copy empties Drive and turns sync off here.
  await b.getByRole('button', { name: 'Delete Google Drive data' }).click()
  await b.getByRole('alertdialog').getByRole('button', { name: 'Delete Google Drive data' }).click()
  await expect(b.getByRole('status').filter({ hasText: 'Google Drive data deleted; sync is off on this device.' })).toBeVisible()
  expect(drive.files).toHaveLength(0)
  // Deleting the cloud copy stays reachable after sync turns off.
  await expect(b.getByRole('button', { name: 'Delete Google Drive data' })).toBeVisible()
  await first.close()
  await second.close()
})

test('an open, visible page picks up another device\'s edit without a reload', async ({ browser }) => {
  const drive = fakeDrive()
  const context = await browser.newContext()
  await context.route('https://www.googleapis.com/**', drive.handle)
  const page = await context.newPage()
  await page.clock.install()
  await installExtensionMock(page)
  await openSync(page)
  await page.getByRole('button', { name: 'Sign in with Google' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Synced with Google Drive.' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Another device saves a new accent while this page stays open and visible.
  const uploaded = JSON.parse(drive.state()!.body.toString())
  const [profileId] = Object.keys(uploaded.profiles) as string[]
  const at = Math.max(...Object.values(uploaded.profiles[profileId].sections).map(section => (section as { at: number }).at)) + 60_000
  uploaded.profiles[profileId].sections.theme.value.color.accent = '#123456'
  uploaded.profiles[profileId].sections.theme.at = at
  uploaded.updatedAt = new Date(at).toISOString()
  drive.state()!.body = Buffer.from(JSON.stringify(uploaded))
  drive.state()!.modified = Date.now()

  // No click, focus change or reload: the periodic check and its debounce pull the change in.
  await page.clock.runFor(35_000)
  await expect.poll(() => accent(page)).toBe('#123456')
  await expect(page.getByRole('status').filter({ hasText: 'Changes from Google Drive were applied. You can undo this.' })).toBeVisible()
  await context.close()
})
