import { test, expect, devices, type Page, type Route } from '@playwright/test'
import { openTab, seedExistingUser } from './helpers'

/**
 * Web sign-in uses a full-page OAuth redirect, so the test answers accounts.google.com with a page that sends the
 * browser back with a token fragment. The Drive REST API is answered from memory.
 */
type DriveFile = { id: string; name: string; mime: string; body: Buffer; modified: number }

function fakeDrive() {
  const files: DriveFile[] = []
  let seq = 0
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' }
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
    if (request.headers().authorization !== 'Bearer web-token') return route.fulfill({ status: 401, headers: cors, body: '' })
    if (url.pathname === '/drive/v3/files' && request.method() === 'GET') {
      return route.fulfill({ headers: cors, json: { files: files.map(file => ({ id: file.id, name: file.name, mimeType: file.mime, size: String(file.body.length), modifiedTime: new Date(file.modified).toISOString() })) } })
    }
    if (url.pathname === '/upload/drive/v3/files' && request.method() === 'POST') {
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

/** Answer Google's consent page with the implicit-grant fragment sent straight back to the app. */
async function answerGoogle(route: Route) {
  const url = new URL(route.request().url())
  const clientId = url.searchParams.get('client_id')!
  const claims = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: clientId, sub: 'google-user-1', nonce: url.searchParams.get('nonce') })).toString('base64url')
  const fragment = new URLSearchParams({
    access_token: 'web-token', expires_in: '3600', token_type: 'Bearer',
    scope: url.searchParams.get('scope')!, state: url.searchParams.get('state')!,
    id_token: `e30.${claims}.sig`,
  })
  const target = `${url.searchParams.get('redirect_uri')}#${fragment}`
  await route.fulfill({ contentType: 'text/html', body: `<!doctype html><script>location.replace(${JSON.stringify(target)})</script>` })
}

const accent = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent').trim().toLowerCase())

async function openSync(page: Page) {
  await page.goto('./')
  await expect(page.locator('.mnt-settings-entry').first()).toBeVisible()
  await page.locator('.mnt-settings-entry').first().click()
  await openTab(page, 'data')
}

async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Sign in with Google' }).click()
  // The full-page redirect returns to the app, which finishes the enable flow after reloading.
  await expect(page.locator('.mnt-settings-entry').first()).toBeVisible()
}

test('web sign-in backs up, restores on a phone, and deletes the cloud copy', async ({ page, browser }) => {
  const drive = fakeDrive()
  await page.route('https://accounts.google.com/**', answerGoogle)
  await page.route('https://www.googleapis.com/**', drive.handle)
  await seedExistingUser(page, { language: 'en' })
  await openSync(page)
  await signIn(page)
  await expect(page.getByRole('status').filter({ hasText: 'Synced with Google Drive.' })).toBeVisible()
  expect(drive.files).toHaveLength(1)
  const uploaded = JSON.parse(drive.state()!.body.toString())
  expect(uploaded.kind).toBe('mnt.sync-state')
  const [profileId] = Object.keys(uploaded.profiles) as string[]
  // The token is kept for this browser session only; it never enters local storage that backups read.
  expect(await page.evaluate(() => localStorage.getItem('mnt.gdrive.token'))).toBeNull()

  uploaded.profiles[profileId].sections.theme.value.color.accent = '#123456'
  uploaded.profiles[profileId].sections.theme.at = Date.now() + 60_000
  uploaded.updatedAt = new Date(uploaded.profiles[profileId].sections.theme.at).toISOString()
  drive.state()!.body = Buffer.from(JSON.stringify(uploaded))

  // A phone-sized browser signs in to the same account and gets the two-choice screen.
  const baseURL = test.info().project.use.baseURL as string
  const phone = await browser.newContext({ ...devices['Pixel 7'], baseURL })
  const mobile = await phone.newPage()
  await mobile.route('https://accounts.google.com/**', answerGoogle)
  await mobile.route('https://www.googleapis.com/**', drive.handle)
  await seedExistingUser(mobile, { language: 'en' })
  await openSync(mobile)
  const signInButton = mobile.getByRole('button', { name: 'Sign in with Google' })
  expect((await signInButton.boundingBox())!.width).toBeGreaterThan(300)
  await signIn(mobile)
  await mobile.locator('.mnt-settings-entry').first().click()
  await openTab(mobile, 'data')
  await expect(mobile.getByText('This device: 1 profile(s)')).toBeVisible()
  await expect(mobile.getByText(/Google Drive: 1 profile\(s\), updated /)).toBeVisible()
  const restore = mobile.getByRole('button', { name: 'Restore from cloud' })
  const backup = mobile.getByRole('button', { name: 'Back up to cloud' })
  expect((await restore.boundingBox())!.width).toBeGreaterThan(300)
  expect((await backup.boundingBox())!.width).toBeGreaterThan(300)
  // Stacked, full-width choices must not push the page sideways at phone width.
  expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await restore.click()
  await mobile.getByRole('alertdialog').getByRole('button', { name: 'Restore from cloud' }).click()
  await expect(mobile.getByRole('status').filter({ hasText: 'Changes from Google Drive were applied. You can undo this.' })).toBeVisible()
  await expect.poll(() => accent(mobile)).toBe('#123456')

  await mobile.getByRole('button', { name: 'Delete Google Drive data' }).click()
  await mobile.getByRole('alertdialog').getByRole('button', { name: 'Delete Google Drive data' }).click()
  await expect(mobile.getByRole('status').filter({ hasText: 'Google Drive data deleted; sync is off on this device.' })).toBeVisible()
  expect(drive.files).toHaveLength(0)
  await phone.close()
})
