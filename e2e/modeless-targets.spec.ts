import { expect, test, type Page } from '@playwright/test'
import { center, launchExtension, loadDragLayer, openApp, readGroups, seedGroups, seedSettings, tile, type ExtensionSession } from './extension-fixture'

test.describe.configure({ timeout: 60_000 })

type Point = { x: number; y: number }
type Device = { name: string; viewport: { width: number; height: number }; touch: boolean }

const devices: Device[] = [
  { name: 'desktop', viewport: { width: 1366, height: 900 }, touch: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, touch: true },
]
const ids = ['a', 'b', 'c', 'd', 'e', 'f']
const bar = (page: Page) => page.locator('.mnt-drop-targets')
const target = (page: Page, kind: 'remove' | 'edit') => page.locator(`.mnt-drop-targets [data-target="${kind}"]`)

async function open(device: Device) {
  const session = await launchExtension({ viewport: device.viewport, hasTouch: device.touch })
  await seedSettings(session)
  await openApp(session)
  await seedGroups(session.page, [{ id: 'desk', name: 'Desktop', items: ids.map(id => ({ id, name: id.toUpperCase() })) }])
  return session
}

/** Picks a website up the way the device does: a mouse drags past the slop, a finger holds, then moves. */
async function pickUp(session: ExtensionSession, device: Device, id: string) {
  const page = session.page, from = await center(tile(page, id))
  if (!device.touch) {
    await loadDragLayer(page, id)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 12, from.y, { steps: 3 })
    await expect(bar(page)).toBeVisible()
    return { to: (point: Point) => page.mouse.move(point.x, point.y, { steps: 12 }), drop: () => page.mouse.up() }
  }
  const cdp = await session.context.newCDPSession(page)
  let at = from
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: Math.round(point.x), y: Math.round(point.y), id: 1 }] : [] })
  await send('touchStart', from)
  await page.waitForTimeout(500)
  for (let step = 1; step <= 4; step++) await send('touchMove', at = { x: from.x, y: from.y + step * 10 })
  await expect(bar(page)).toBeVisible()
  return {
    to: async (point: Point) => {
      const start = at
      for (let step = 1; step <= 12; step++) await send('touchMove', at = { x: start.x + (point.x - start.x) * step / 12, y: start.y + (point.y - start.y) * step / 12 })
    },
    drop: () => send('touchEnd'),
  }
}

/** Fixed elements that cover the clock, the search box or the websites; the menu the person opened is exempt. */
const fixedOverWidgets = (page: Page) => page.evaluate(() => {
  const widgets = Array.from(document.querySelectorAll('.clock, .search, .bookmarks'), node => node.getBoundingClientRect())
  const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  return Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(node => {
    if (node.closest('[role="menu"]') || getComputedStyle(node).position !== 'fixed') return false
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && widgets.some(widget => overlaps(rect, widget))
  }).map(node => node.className || node.tagName)
})

for (const device of devices) {
  test.describe(device.name, () => {
    test('a drop on Remove removes the website, and undo restores the exact order', async () => {
      const session = await open(device)
      try {
        const page = session.page
        const before = await readGroups(page)
        const drag = await pickUp(session, device, 'c')
        await drag.to(await center(target(page, 'remove')))
        await expect(target(page, 'remove')).toHaveAttribute('data-hot')
        await expect(target(page, 'edit')).not.toHaveAttribute('data-hot')
        await expect(page.locator('#mnt-gesture-live')).toHaveText('Release to remove C.')
        await page.screenshot({ path: test.info().outputPath(`over-remove-${device.name}.png`) })
        await drag.drop()
        await expect(bar(page)).toHaveCount(0)
        await expect(page.locator('.bookmarks [data-sortable-id]')).toHaveCount(ids.length - 1)
        await expect(tile(page, 'c')).toHaveCount(0)
        await expect(page.locator('.undo-toast')).toContainText('Undo')
        if (device.touch) await page.locator('.undo-toast button').tap()
        else await page.keyboard.press('Control+z')
        await expect(page.locator('.bookmarks [data-sortable-id]')).toHaveCount(ids.length)
        await expect.poll(() => readGroups(page)).toEqual(before)
        expect(await page.locator('.bookmarks [data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(ids)
      } finally { await session.close() }
    })

    test('a drop on Edit opens the website editor with focus in the name', async () => {
      const session = await open(device)
      try {
        const page = session.page
        const drag = await pickUp(session, device, 'b')
        await drag.to(await center(target(page, 'edit')))
        await expect(target(page, 'edit')).toHaveAttribute('data-hot')
        await drag.drop()
        const editor = page.getByRole('dialog', { name: 'Edit website' })
        await expect(editor).toBeVisible()
        await expect(editor.getByLabel('Name', { exact: true })).toBeFocused()
        await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('B')
        await expect(page.locator('.bookmarks [data-sortable-id]')).toHaveCount(ids.length)
      } finally { await session.close() }
    })

    test('the drop targets show only mid-drag; at rest and with the menu open nothing fixed covers the widgets', async () => {
      const session = await open(device)
      try {
        const page = session.page
        await expect(bar(page)).toHaveCount(0)
        expect(await fixedOverWidgets(page)).toEqual([])

        const drag = await pickUp(session, device, 'd')
        await expect(bar(page)).toHaveAttribute('aria-hidden', 'true')
        expect(await bar(page).evaluate(node => node.querySelectorAll('button, a, input, [tabindex]').length)).toBe(0)
        await expect(page.locator('[data-widget="clock"]')).toHaveCSS('opacity', '0.25')
        await drag.to({ x: 4, y: device.viewport.height - 4 })
        await drag.drop()
        await expect(bar(page)).toHaveCount(0)
        await expect(page.locator('[data-widget="clock"]')).toHaveCSS('opacity', '1')

        // The menu: a right click, or a held finger lifted in place.
        const at = await center(tile(page, 'e'))
        if (device.touch) {
          const cdp = await session.context.newCDPSession(page)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(at.x), y: Math.round(at.y), id: 1 }] })
          await page.waitForTimeout(500)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        } else await tile(page, 'e').click({ button: 'right' })
        await expect(page.getByRole('menu')).toBeVisible()
        await expect(bar(page)).toHaveCount(0)
        expect(await fixedOverWidgets(page)).toEqual([])
      } finally { await session.close() }
    })
  })
}
