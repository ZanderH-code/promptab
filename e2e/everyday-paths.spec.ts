import { test, expect, type Page } from '@playwright/test'
import { seedExistingUser } from './helpers'

const mode = (page: Page) => page.locator('main.app').getAttribute('data-theme-mode')

/** A spot on the page background, left of the content, where a long press opens the page menu. */
async function blankSpot(page: Page) {
  const point = { x: 6, y: Math.round(page.viewportSize()!.height / 2) }
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a, button, input, [data-sortable-id], .mnt-group-title') ?? null, point)
  expect(hit).toBeNull()
  return point
}

async function longPress(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.waitForTimeout(700)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('switches light and dark in two taps from the page menu, and the choice survives a reload', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.clock')).toBeVisible()
    expect(await mode(page)).toBe('dark')
    const { x, y } = await blankSpot(page)

    await longPress(page, x, y)
    await page.getByRole('menuitem', { name: 'Switch to light mode' }).tap()
    await expect(page.locator('main.app')).toHaveAttribute('data-theme-mode', 'light')
    await expect(page.getByRole('menu')).toHaveCount(0)

    await page.reload()
    await expect(page.locator('main.app')).toHaveAttribute('data-theme-mode', 'light')
    await longPress(page, x, y)
    await page.getByRole('menuitem', { name: 'Switch to dark mode' }).tap()
    await expect(page.locator('main.app')).toHaveAttribute('data-theme-mode', 'dark')
  })
})

test('desktop: right-click on the page offers the other mode', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  await page.mouse.click(8, 450, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Switch to light mode' }).click()
  await expect(page.locator('main.app')).toHaveAttribute('data-theme-mode', 'light')
})

test('keyboard: the websites come before the settings handle, and the accent swatch is still reachable', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  const focused = () => page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    return element?.closest('a.mnt-link') ? `site:${(element.closest('a') as HTMLAnchorElement).href}` : element?.getAttribute('aria-label') ?? element?.tagName ?? ''
  })
  const stops: string[] = []
  for (let presses = 0; presses < 40 && !stops.includes('Accent colour'); presses++) {
    await page.keyboard.press('Tab')
    stops.push(await focused())
  }
  const firstSite = stops.findIndex(stop => stop.startsWith('site:'))
  const settings = stops.indexOf('Open settings')
  const swatch = stops.indexOf('Accent colour')
  expect(firstSite).toBeGreaterThanOrEqual(0)
  expect(settings).toBeGreaterThan(stops.findLastIndex(stop => stop.startsWith('site:')))
  expect(swatch).toBe(settings + 1)
  // Focus reveals the handle, so the swatch is visible when the keyboard lands on it.
  await expect(page.locator('.wb-edge-handle')).toHaveCSS('opacity', '1')
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true })

  test('the settings handle never covers a group heading button', async ({ page }) => {
    await seedExistingUser(page)
    await page.goto('/')
    await expect(page.locator('.clock')).toBeVisible()
    // Two groups in sections display with enough websites to scroll, so a heading can sit level with the handle.
    await page.evaluate(() => {
      const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
      const key = 'profiles:v2:generation:' + index.generation
      const snapshot = JSON.parse(localStorage.getItem(key)!)
      const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
      const item = profile.bookmarks.groups[0].items[0]
      const items = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => ({ ...item, id: `${prefix}${n}`, name: `${prefix}${n}`, builtinName: undefined, builtinGroup: undefined }))
      profile.bookmarks.groups = [
        { id: 'a', name: 'First', collapsed: false, items: items('a', 30) },
        { id: 'b', name: 'Second', collapsed: false, items: items('b', 30) },
      ]
      for (const widget of profile.widgets) if (widget.type === 'bookmarks') widget.props = { ...widget.props, groupDisplay: 'sections', showGroupTitles: true }
      localStorage.setItem(key, JSON.stringify(snapshot))
    })
    await page.reload()
    const handle = page.locator('.wb-edge-handle')
    const more = page.locator('.mnt-group-more').nth(1)
    await expect(more).toBeVisible()
    // Scroll the second heading level with the handle's centre.
    const [handleBox, moreBox] = [(await handle.boundingBox())!, (await more.boundingBox())!]
    await page.mouse.move(384, 600)
    await page.mouse.wheel(0, Math.round(moreBox.y + moreBox.height / 2 - (handleBox.y + handleBox.height / 2)))
    await expect.poll(async () => { const box = (await more.boundingBox())!; return Math.abs(box.y + box.height / 2 - (handleBox.y + handleBox.height / 2)) }).toBeLessThan(4)
    const box = (await more.boundingBox())!
    const hit = await more.evaluate((button, point) => { const element = document.elementFromPoint(point.x, point.y); return element === button || button.contains(element) }, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    expect(hit).toBe(true)
    expect(box.x + box.width).toBeLessThanOrEqual(handleBox.x)
  })
})
