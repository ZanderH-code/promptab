import { expect, test } from '@playwright/test'

test.describe.configure({ timeout: 60_000 })
import {
  center, expectIntegrity, launchExtension, loadDragLayer, openApp, readGroups, seedGroups, seedSettings, tile, waitForOrders,
  type ExtensionSession, type SeedGroup,
} from './extension-fixture'
import { waitForDragStart, waitForOver } from './drag-follow-fixture'

const item = (id: string) => ({ id, name: id.toUpperCase() })

async function setup(session: ExtensionSession, groups: SeedGroup[]) {
  await seedSettings(session)
  await openApp(session)
  await seedGroups(session.page, groups)
}


test('touch: hold and move reorders, hold opens the menu, swipe scrolls, tap navigates', async () => {
  const session = await launchExtension({ hasTouch: true, viewport: { width: 900, height: 800 } })
  try {
    const items = Array.from({ length: 40 }, (_, index) => index === 0
      ? { id: 'i0', name: 'I0', url: 'https://example.com/tap' }
      : item(`i${index}`))
    await setup(session, [{ id: 'desk', name: 'Desktop', items }])
    const page = session.page
    await page.route('https://example.com/tap', route => route.fulfill({ contentType: 'text/html', body: '<title>tap</title>ok' }))
    await loadDragLayer(page, 'i1')
    const cdp = await session.context.newCDPSession(page)
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Array<{ x: number; y: number }>) => {
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, index) => ({ x: Math.round(point.x), y: Math.round(point.y), id: index + 1 })) })
    }

    const from = await center(tile(page, 'i2')), to = await center(tile(page, 'i1'))
    await touch('touchStart', [from])
    // Move as soon as the overlay proves the 350 ms sensor has activated: the first move cancels
    // the app's 550 ms long-press menu, which would otherwise win the race and end the drag.
    await waitForDragStart(page)
    for (let step = 1; step <= 6; step++) await touch('touchMove', [{ x: from.x + (to.x - from.x) * step / 6, y: from.y + (to.y - from.y) * step / 6 }])
    // Release only after dnd-kit has processed the last move and resolved `over` to the target.
    await waitForOver(page, 'i2', 'i1')
    await touch('touchEnd', [])
    await waitForOrders(page, [['i0', 'i2', 'i1', ...Array.from({ length: 37 }, (_, index) => `i${index + 3}`)]])

    const hold = await center(tile(page, 'i3'))
    await touch('touchStart', [hold])
    await expect(page.getByRole('menu')).toBeVisible({ timeout: 3000 })
    await touch('touchEnd', [])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    // Releasing a long-press that opened the menu must never trigger navigation on the underlying link.
    expect(page.url()).toContain('chrome-extension://')
    // The menu cancels the drag it interrupted; let that settle before the next touch sequence.
    await expect(page.locator('[data-dragging]')).toHaveCount(0)

    await page.evaluate(() => document.querySelector('#canvas-pane')!.scrollTo({ top: 0, behavior: 'instant' }))
    await expect.poll(() => page.evaluate(() => document.querySelector('#canvas-pane')!.scrollTop)).toBe(0)
    const swipe = await center(tile(page, 'i4'))
    await touch('touchStart', [swipe])
    await touch('touchMove', [{ x: swipe.x, y: swipe.y - 80 }])
    await touch('touchMove', [{ x: swipe.x, y: swipe.y - 160 }])
    await touch('touchEnd', [])
    await expect.poll(() => page.evaluate(() => document.querySelector('#canvas-pane')!.scrollTop)).toBeGreaterThan(0)
    // A tap during the swipe's fling only stops it and Chrome emits no click; wait for it to settle.
    await page.evaluate(() => new Promise<void>(resolve => {
      const pane = document.querySelector('#canvas-pane')!
      let last = pane.scrollTop, still = 0
      const tick = () => {
        const y = pane.scrollTop
        if (y === last) { if (++still > 2) return resolve() } else { last = y; still = 0 }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }))
    // A swipe that outran the sensor stays a drag until release; it must not still be live at the tap.
    await expect(page.locator('[data-dragging]')).toHaveCount(0)

    await page.evaluate(() => document.querySelector('#canvas-pane')!.scrollTo({ top: 0, behavior: 'instant' }))
    await expect.poll(() => page.evaluate(() => document.querySelector('#canvas-pane')!.scrollTop)).toBe(0)
    const tapped = await center(tile(page, 'i0'))
    await page.touchscreen.tap(tapped.x, tapped.y)
    await page.waitForURL('https://example.com/tap')
  } finally { await session.close() }
})

test('touch: hold and move reorders at 390px', async () => {
  const session = await launchExtension({ hasTouch: true, viewport: { width: 390, height: 844 } })
  try {
    await setup(session, [
      { id: 'desk', name: 'Desktop', items: ['a', 'b', 'c'].map(item) },
      { id: 'folder-work', name: 'Work', items: [item('w1')] },
    ])
    const page = session.page
    const before = await readGroups(page)
    await loadDragLayer(page, 'a')
    const cdp = await session.context.newCDPSession(page)
    const from = await center(tile(page, 'c')), to = await center(tile(page, 'a'))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(from.x), y: Math.round(from.y), id: 1 }] })
    // Move as soon as the overlay proves the 350 ms sensor has activated: the first move cancels
    // the app's 550 ms long-press menu, which would otherwise win the race and end the drag.
    await waitForDragStart(page)
    for (let step = 1; step <= 6; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(from.x + (to.x - from.x) * step / 6), y: Math.round(from.y + (to.y - from.y) * step / 6), id: 1 }] })
    }
    // Release only after dnd-kit has processed the last move and resolved `over` to the target.
    await waitForOver(page, 'c', 'a')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await waitForOrders(page, [['c', 'a', 'b'], ['w1']])
    expectIntegrity(before, await readGroups(page))
  } finally { await session.close() }
})

test('touch: the first touch opens the menu before the drag layer has loaded', async () => {
  const session = await launchExtension({ hasTouch: true, viewport: { width: 900, height: 800 } })
  try {
    await setup(session, [{ id: 'desk', name: 'Desktop', items: ['a', 'b'].map(item) }])
    const page = session.page
    await expect(page.locator('.bookmarks[data-display-drag]')).toHaveCount(0)
    const cdp = await session.context.newCDPSession(page)
    const point = await center(tile(page, 'a'))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(point.x), y: Math.round(point.y), id: 1 }] })
    await expect(page.getByRole('menu')).toBeVisible({ timeout: 3000 })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    // The grid only swaps after a gesture, once the menu is gone; a tap on the title is inert.
    await expect(page.locator('.shortcuts-heading')).toBeVisible()
    const title = await center(page.locator('.shortcuts-heading'))
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(title.x), y: Math.round(title.y), id: 1 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.locator('.bookmarks[data-display-drag]')).toBeVisible()
  } finally { await session.close() }
})
