import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { center, launchExtension, openApp, seedGroups, seedSettings, tile, type ExtensionSession } from './extension-fixture'

test.describe.configure({ timeout: 60_000 })

const ids = Array.from({ length: 16 }, (_, index) => `w${index + 1}`)

async function setup(session: ExtensionSession) {
  await seedSettings(session)
  await openApp(session)
  await seedGroups(session.page, [{ id: 'desk', name: 'Desktop', items: ids.map(id => ({ id, name: id.toUpperCase() })) }])
}

/** Websites whose whole tile is on screen and painted; the floating copy of a lifted one counts too. */
const fullyVisible = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('.shortcut')).filter(node => {
  const rect = node.getBoundingClientRect()
  return rect.width > 0 && rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth && node.checkVisibility({ visibilityProperty: true })
}).length)

const scrolled = (page: Page) => page.evaluate(() => (document.querySelector('#canvas-pane')?.scrollTop ?? 0) + (document.scrollingElement?.scrollTop ?? 0))

function touches(cdp: CDPSession) {
  return (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: Math.round(point.x), y: Math.round(point.y), id: 1 }] : [] })
}

test('phone: holding and dragging never hides websites, and a short hold still scrolls', async () => {
  const session = await launchExtension({ hasTouch: true, viewport: { width: 390, height: 844 } })
  try {
    await setup(session)
    const page = session.page
    const touch = touches(await session.context.newCDPSession(page))
    const atRest = await fullyVisible(page)
    expect(atRest).toBeGreaterThan(0)

    // The first touch on a fresh page loads the gesture engine, and the long press still counts from the
    // touch. Hold 500 ms, then move 40 px: the menu closes and the website is dragged.
    const hold = await center(tile(page, 'w2'))
    await touch('touchStart', hold)
    await page.waitForTimeout(500)
    for (let step = 1; step <= 4; step++) await touch('touchMove', { x: hold.x, y: hold.y + step * 10 })
    await expect(page.locator('.bookmarks [data-sortable-id="w2"][data-dragging]')).toHaveCount(1)
    await expect(page.locator('.mnt-drag-float')).toHaveCount(1)
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect(await fullyVisible(page)).toBeGreaterThanOrEqual(atRest)
    await touch('touchEnd')
    await expect(page.locator('[data-dragging], .mnt-drag-float')).toHaveCount(0)

    // Hold 500 ms without moving: the menu opens over the grid, which keeps every website in view.
    const menuAt = await center(tile(page, 'w3'))
    await touch('touchStart', menuAt)
    await page.waitForTimeout(500)
    await expect(page.getByRole('menu')).toBeVisible()
    expect(await fullyVisible(page)).toBeGreaterThanOrEqual(atRest)
    await touch('touchEnd')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)

    // Hold 300 ms, then move: a scroll, nothing lifts.
    const swipe = await center(tile(page, 'w9'))
    await touch('touchStart', swipe)
    await page.waitForTimeout(300)
    for (let step = 1; step <= 6; step++) await touch('touchMove', { x: swipe.x, y: swipe.y - step * 30 })
    await expect(page.locator('[data-dragging], .mnt-drag-float')).toHaveCount(0)
    await touch('touchEnd')
    await expect.poll(() => scrolled(page)).toBeGreaterThan(0)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.locator('[data-dragging], .mnt-drag-float')).toHaveCount(0)
  } finally { await session.close() }
})
