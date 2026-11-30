import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { openTab, seedExistingUser, setAccent } from './helpers'

const BAD_PACK = {
  kind: 'mnt.theme-pack',
  meta: { name: 'Neon' },
  theme: { mode: 'sepia', radius: 400, color: { bg: 'not-a-colour', text: '#ffffff', accent: '#7ee0c3' } },
}
const GOOD_PACK = {
  kind: 'mnt.theme-pack',
  meta: { name: 'Neon' },
  theme: { mode: 'dark', radius: 12, color: { bg: '#10141b', text: '#ffffff', accent: '#7ee0c3' } },
  css: '.mnt-clock { letter-spacing: 0.1em; }',
}
const reply = (pack: unknown) => `Here is a neon theme for you!\n\n\`\`\`json\n${JSON.stringify(pack, null, 2)}\n\`\`\`\n\nEnjoy.`

const settingsEntry = (page: Page) => page.locator('.mnt-settings-entry')
const replyBox = (page: Page) => page.locator('.sd-ai textarea:not(.sd-ai-request)')
const cssEditor = (page: Page) => page.locator('.sd-css .cm-content[contenteditable="true"]')
const accent = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent').trim().toLowerCase())

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('**/favicon.ico', route => route.abort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await seedExistingUser(page)
  await page.goto('/')
  await expect(settingsEntry(page)).toBeVisible()
})

test('a faulty AI reply is located, fixed and applied, with an undo snapshot', async ({ page }) => {
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })

  await settingsEntry(page).click()
  await openTab(page, 'ai')
  await replyBox(page).fill(reply(BAD_PACK))

  const problems = page.locator('.sd-ai-group[data-kind="problem"]')
  await expect(problems).toBeVisible()
  await expect(problems).toContainText('theme.mode')
  await expect(problems).toContainText('theme.radius')
  await expect(problems).toContainText('theme.color.bg')
  const apply = page.locator('.sd-ai .sd-button', { hasText: /^(应用|Apply)$/ })
  await expect(apply).toHaveCount(0)

  // "Copy repair prompt" hands the same problems back, numbered, ready to paste into the chat.
  await page.locator('.sd-ai .wb-repair-btn', { hasText: /^(复制修复指令|Copy repair prompt)$/ }).click()
  const feedback = await page.evaluate(() => navigator.clipboard.readText())
  expect(feedback).toContain('1. ')
  expect(feedback).toContain('theme.mode')
  expect(feedback).toContain('json')

  // The corrected reply passes, previews behind a banner, and applies from there.
  const before = await accent(page)
  await replyBox(page).fill(reply(GOOD_PACK))
  await expect(problems).toHaveCount(0)
  await expect(page.locator('.sd-ai-ok')).toBeVisible()
  await expect(page.getByRole('button', { name: /^(AI 预览|AI preview)$/ })).toHaveAttribute('aria-pressed', 'true')
  const banner = page.locator('.mnt-banner[data-kind="preview"]')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('Neon')
  await expect.poll(() => accent(page)).toBe('#7ee0c3')

  await banner.getByRole('button', { name: /^(应用|Apply)$/ }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('.undo-toast')).toBeVisible()
  await expect.poll(() => accent(page)).toBe('#7ee0c3')
  expect(before).not.toBe('#7ee0c3')

  await page.reload()
  await expect(settingsEntry(page)).toBeVisible()
  await expect.poll(() => accent(page)).toBe('#7ee0c3')
  expect(errors.filter(text => /Content Security Policy|CSP/i.test(text))).toEqual([])
})

test('discarding a preview leaves the saved theme alone', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'ai')
  const before = await accent(page)
  await replyBox(page).fill(reply(GOOD_PACK))
  await expect(page.getByRole('button', { name: /^(AI 预览|AI preview)$/ })).toHaveAttribute('aria-pressed', 'true')
  const banner = page.locator('.mnt-banner[data-kind="preview"]')
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: /^(放弃|Discard)$/ }).click()
  await expect(banner).toHaveCount(0)
  await expect.poll(() => accent(page)).toBe(before)
})

test('exported theme files round-trip through preview, apply, undo and AI reply', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'appearance')
  const originalAccent = await accent(page)
  await openTab(page, 'ai')
  await page.getByRole('button', { name: /^(导出主题包|Export theme pack)$/ }).click()
  await expect(page.getByText(/Local wallpapers|本地壁纸/)).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /^(下载 \.json|Download \.json)$/ }).click()
  const download = await downloadPromise
  const bytes = await readFile((await download.path())!)
  const pack = JSON.parse(bytes.toString())
  expect(pack.kind).toBe('mnt.theme-pack')
  expect(pack.packVersion).toBe(2)

  await page.getByRole('button', { name: /^(复制为 AI 回复|Copy as AI reply)$/ }).click()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('```json')
  expect(copied.match(/```/g)).toHaveLength(2)
  const submissionLink = page.getByRole('link', { name: /^(提交到画廊|Submit to gallery)$/ })
  await expect(submissionLink).toBeVisible()
  const submission = new URL((await submissionLink.getAttribute('href'))!)
  expect(submission.searchParams.get('template')).toBe('theme_submission.yml')
  expect(submission.searchParams.get('title')).toContain('Exported theme')
  expect(await submissionLink.getAttribute('href')).not.toContain('mnt.theme-pack')

  await page.getByRole('button', { name: /^(取消|Cancel)$/ }).click()
  await replyBox(page).fill(copied)
  await expect(page.locator('.sd-ai-ok')).toBeVisible()
  await page.getByRole('button', { name: /^(当前生效|Active)$/ }).click()
  await setAccent(page, '#223344')
  await expect.poll(() => accent(page)).toBe('#223344')
  await openTab(page, 'ai')
  await page.locator('.sd-ai input[type="file"]').setInputFiles({ name: 'theme-pack.json', mimeType: 'application/json', buffer: bytes })
  await expect(page.locator('.sd-ai-ok')).toBeVisible()
  await expect(page.getByRole('button', { name: /^(AI 预览|AI preview)$/ })).toHaveAttribute('aria-pressed', 'true')
  const banner = page.locator('.mnt-banner[data-kind="preview"]')
  await expect(banner).toBeVisible()
  await expect.poll(() => accent(page)).toBe(originalAccent)
  await banner.getByRole('button', { name: /^(应用|Apply)$/ }).click()
  await expect(page.locator('.undo-toast')).toBeVisible()
  await page.locator('.undo-toast').getByRole('button', { name: /^(撤销|Undo)$/i }).click()
  await expect.poll(() => accent(page)).toBe('#223344')
})

test('theme export retains portable CSS and reports removed asset declarations', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'style')
  await cssEditor(page).fill('.mnt-clock { color: red; background-image: url(data:image/png;base64,AAAA) }')
  await page.locator('.sd-css .sd-button', { hasText: /^(应用|Apply)$/ }).click()
  await openTab(page, 'ai')
  await page.getByRole('button', { name: /^(导出主题包|Export theme pack)$/ }).click()
  const dialog = page.getByRole('dialog', { name: /^(导出主题包|Export theme pack)$/ })
  const removed = dialog.getByText(/1 CSS declarations|已省略 1 条/)
  await expect(removed).toBeVisible()
  const exclude = dialog.getByRole('checkbox', { name: /^(不导出自定义 CSS|Exclude custom CSS)$/ })
  await exclude.check()
  await expect(removed).toHaveCount(0)
  await exclude.uncheck()
  await expect(removed).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: /^(下载 \.json|Download \.json)$/ }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('exported-theme.theme-pack.json')
  const pack = JSON.parse((await readFile((await download.path())!)).toString())
  expect(pack.css).toContain('color:red')
  expect(pack.css).not.toContain('data:image/')
})

test('loads the CSS editor only when the style tab opens', async ({ page }) => {
  const editorRequests: string[] = []
  page.on('request', request => { if (/\/CssCodeMirror-[^/]+\.js(?:\?|$)/.test(request.url())) editorRequests.push(request.url()) })
  // Reload with the listener in place to include every request made during startup.
  await page.reload()
  await expect(settingsEntry(page)).toBeVisible()
  expect(editorRequests).toEqual([])
  await settingsEntry(page).click()
  expect(editorRequests).toEqual([])
  await openTab(page, 'style')
  await expect(cssEditor(page)).toBeVisible()
  expect(editorRequests).toHaveLength(1)
})

test('CSS cannot hide the settings entry even with !important, and stays applied', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'style')

  // Hiding attempts lose to the guard layer even with !important.
  await cssEditor(page).fill('.mnt-settings-entry { display: none !important; visibility: hidden !important; opacity: 0 !important; transform: translateX(-9999px) !important; }\n.mnt-header { display: none !important; }')
  await page.locator('.sd-css .sd-button', { hasText: /^(应用|Apply)$/ }).click()
  await page.getByRole('button', { name: /^(关闭设置|Close settings)$/ }).click()
  // The stylesheet is still in the page (nothing was rolled back): the guard layer alone kept the entry usable.
  await expect(page.locator('#mnt-user-css')).toHaveCount(1)
  await expect(settingsEntry(page)).toBeVisible()
  const box = await settingsEntry(page).boundingBox()
  expect(box && box.width > 8 && box.height > 8 && box.x >= 0 && box.y >= 0).toBe(true)
  await settingsEntry(page).click()
  await expect(page.getByRole('tab', { name: /^(画布与组件|Canvas & Widgets)$/ })).toBeVisible()
})

test('a stylesheet that paints over the settings entry is removed automatically', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'style')
  await cssEditor(page).fill('body::after { content: ""; position: fixed; inset: 0; z-index: 2147483000; }\nhtml::before { content: ""; position: fixed; inset: 0; z-index: 2147483000; }')
  await page.locator('.sd-css .sd-button', { hasText: /^(应用|Apply)$/ }).click()
  await expect(page.locator('#mnt-user-css')).toHaveCount(0, { timeout: 5000 })
  await expect(page.locator('.error[role="alert"]')).toBeVisible()
  await expect(settingsEntry(page)).toBeVisible()
  await page.getByRole('button', { name: /^(关闭设置|Close settings)$/ }).click()
  await settingsEntry(page).click()
})

test('#safe pauses custom CSS and the banner exits it', async ({ page }) => {
  await settingsEntry(page).click()
  await openTab(page, 'style')
  await cssEditor(page).fill('.mnt-clock { color: rgb(255, 0, 0); }')
  await page.locator('.sd-css .sd-button', { hasText: /^(应用|Apply)$/ }).click()
  await expect(page.locator('#mnt-user-css')).toHaveCount(1)

  await page.goto('/#safe')
  await page.reload()
  const banner = page.locator('.mnt-banner[data-kind="safe"]')
  await expect(banner).toBeVisible()
  await expect(page.locator('#mnt-user-css')).toHaveCount(0)
  await banner.getByRole('button', { name: /^(退出|Exit)$/ }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('#mnt-user-css')).toHaveCount(1)
})

test('three quick Esc presses enter safe mode', async ({ page }) => {
  await page.locator('body').click({ position: { x: 5, y: 400 } })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.mnt-banner[data-kind="safe"]')).toBeVisible()
  expect(page.url()).toContain('#safe')
})

test('CSS that applies but looks wrong is flagged in the editor and handed back to the AI', async ({ page }) => {
  const boxed = '.mnt-bookmark-tile { border: 1px solid var(--mnt-border); }'
  await settingsEntry(page).click()
  await openTab(page, 'style')
  await cssEditor(page).fill(boxed)
  const warnings = page.locator('.sd-css-warnings')
  await expect(warnings).toContainText('.mnt-bookmark-tile')
  await expect(warnings).toContainText(/\.mnt-link-icon/)
  // A warning never blocks applying.
  await expect(page.locator('.sd-css .sd-button', { hasText: /^(应用|Apply)$/ })).toBeEnabled()
  await cssEditor(page).fill('.mnt-bookmark-tile .mnt-link-icon { border: 1px solid var(--mnt-border); }')
  await expect(warnings).toHaveCount(0)

  await openTab(page, 'ai')
  await replyBox(page).fill(reply({ kind: 'mnt.theme-pack', meta: { name: 'Boxed' }, css: boxed }))
  await expect(page.locator('.sd-ai-group[data-kind="problem"]')).toHaveCount(0)
  await expect(page.locator('.wb-diag[data-state="warning"]')).toContainText('.mnt-bookmark-tile')
  await page.locator('.sd-ai .sd-button', { hasText: /^(复制修改意见给 AI|Copy feedback for the AI)$/ }).click()
  const feedback = await page.evaluate(() => navigator.clipboard.readText())
  expect(feedback).toContain('1. ')
  expect(feedback).toContain('.mnt-bookmark-tile')
})
