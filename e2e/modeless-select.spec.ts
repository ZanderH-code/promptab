import { expect, test, type Locator, type Page } from '@playwright/test'
import { center, idsOf, launchExtension, loadDragLayer, openApp, readGroups, seedGroups, seedSettings, tile, type ExtensionSession, type SeedGroup, type StoredGroup } from './extension-fixture'

declare const chrome: {
  storage: { local: { get(keys: null): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> } }
}

test.describe.configure({ timeout: 90_000 })

type Point = { x: number; y: number }
type Device = { name: string; viewport: { width: number; height: number }; touch: boolean }
const devices: Device[] = [
  { name: 'desktop', viewport: { width: 1366, height: 900 }, touch: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, touch: true },
]
const groups: SeedGroup[] = [
  { id: 'desk', name: 'Desktop', items: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() })) },
  { id: 'work', name: 'Work', items: ['w1', 'w2'].map(id => ({ id, name: id.toUpperCase() })) },
]
const selected = (page: Page) => page.locator('.bookmarks [data-selected]')
const status = (page: Page) => page.locator('.mnt-selection')
const header = (page: Page, group: string) => page.locator(`[data-drop-group="${group}"] > .mnt-group-title`)
const target = (page: Page, kind: 'remove' | 'edit') => page.locator(`.mnt-drop-targets [data-target="${kind}"]`)
const item = (page: Page, name: string) => page.getByRole('menuitem', { name })
const live = (page: Page) => page.locator('#mnt-gesture-live')

async function open(device: Device, display: 'folders' | 'sections') {
  const session = await launchExtension({ viewport: device.viewport, hasTouch: device.touch })
  await seedSettings(session)
  await openApp(session)
  if (display === 'sections') await session.page.evaluate(async () => {
    const all = await chrome.storage.local.get(null)
    const index = JSON.parse(String(all['profiles:v2:index']))
    const key = `profiles:v2:generation:${index.generation}`
    const snapshot = JSON.parse(String(all[key]))
    const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
    for (const widget of profile.widgets) if (widget.type === 'bookmarks') widget.props = { ...widget.props, groupDisplay: 'sections' }
    await chrome.storage.local.set({ [key]: JSON.stringify(snapshot) })
  })
  await seedGroups(session.page, groups)
  return session
}

function touches(session: ExtensionSession) {
  const cdp = session.context.newCDPSession(session.page)
  return async (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: Point) =>
    (await cdp).send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: Math.round(point.x), y: Math.round(point.y), id: 1 }] : [] })
}

/**
 * Selects websites the way the device does. The first: a Shift-click, or on a phone the menu's Select.
 * The rest: a plain click or tap, which selects once anything is selected.
 */
async function select(session: ExtensionSession, device: Device, ids: string[]) {
  const page = session.page
  const [first, ...rest] = ids
  if (device.touch) {
    const touch = touches(session), at = await center(tile(page, first).locator('a'))
    await touch('touchStart', at)
    await page.waitForTimeout(650)
    await touch('touchEnd')
    await page.getByRole('menuitem', { name: 'Select' }).tap()
  } else await tile(page, first).locator('a').click({ modifiers: ['Shift'] })
  await expect(selected(page)).toHaveCount(1)
  for (const id of rest) {
    if (device.touch) await tile(page, id).locator('a').tap()
    else await tile(page, id).locator('a').click()
  }
  await expect(selected(page)).toHaveCount(ids.length)
  await expect(status(page)).toContainText(`${ids.length} selected`)
}

/** Lifts a website: a mouse drags past the slop, a finger holds, then moves. Returns how to move and drop it. */
async function pickUp(session: ExtensionSession, device: Device, id: string) {
  const page = session.page, from = await center(tile(page, id))
  if (!device.touch) {
    await loadDragLayer(page, id)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 12, from.y, { steps: 3 })
    await expect(page.locator('.mnt-drag-float')).toHaveCount(1)
    return { to: (point: Point) => page.mouse.move(point.x, point.y, { steps: 12 }), drop: () => page.mouse.up() }
  }
  const touch = touches(session)
  let at = from
  await touch('touchStart', from)
  await page.waitForTimeout(500)
  for (let step = 1; step <= 4; step++) await touch('touchMove', at = { x: from.x, y: from.y + step * 10 })
  await expect(page.locator('.mnt-drag-float')).toHaveCount(1)
  return {
    to: async (point: Point) => {
      const start = at
      for (let step = 1; step <= 12; step++) await touch('touchMove', at = { x: start.x + (point.x - start.x) * step / 12, y: start.y + (point.y - start.y) * step / 12 })
    },
    drop: () => touch('touchEnd'),
  }
}

async function undo(device: Device, page: Page, before: StoredGroup[]) {
  if (device.touch) await page.locator('.undo-toast button').tap()
  else await page.keyboard.press('Control+z')
  await expect.poll(() => readGroups(page)).toEqual(before)
}

/** The fixed elements on screen, which could cover the widgets. */
const fixedNodes = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(node => {
  const rect = node.getBoundingClientRect()
  return getComputedStyle(node).position === 'fixed' && rect.width > 0 && rect.height > 0 && node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
}).map(node => node.className || node.tagName))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(name) })
const focusLink = (page: Page, id: string): Promise<void> => tile(page, id).locator('a').focus()
const name = (locator: Locator) => locator.evaluate(node => node.textContent)

for (const device of devices) {
  test.describe(device.name, () => {
    test('three selected websites drag to another group together, in order, and one undo restores them', async () => {
      const session = await open(device, 'sections')
      const page = session.page
      await page.clock.setFixedTime(new Date('2026-12-01T09:30:00Z'))
      try {
        const before = await readGroups(page)
        const atRest = await fixedNodes(page)
        await select(session, device, ['a', 'c', 'd'])
        // The count sits in the page's flow, so selecting puts nothing fixed over the widgets. Each selected website says so.
        expect(await fixedNodes(page)).toEqual(atRest)
        await expect(status(page)).toHaveCSS('position', 'static')
        expect(await name(tile(page, 'c').locator('a'))).toMatch(/^Selected/)
        await expect(tile(page, 'b')).not.toHaveAttribute('data-selected')
        await shot(page, `selected-3-${device.name}.png`)

        const drag = await pickUp(session, device, 'c')
        await expect(page.locator('.mnt-drag-float .mnt-carry-count')).toHaveText('3')
        await expect(page.locator('.mnt-drag-float .mnt-link-name')).toHaveText('C')
        await expect(target(page, 'edit')).toHaveCount(0)
        await expect(target(page, 'remove')).toHaveCount(1)
        for (const id of ['a', 'c', 'd']) await expect(tile(page, id)).toBeHidden()
        await expect(live(page)).toHaveText('Picked up 3 websites.')
        await drag.to(await center(header(page, 'work')))
        await shot(page, `carry-3-${device.name}.png`)
        await drag.drop()

        await expect.poll(async () => idsOf(await readGroups(page))).toEqual([['b'], ['w1', 'w2', 'a', 'c', 'd']])
        await expect(selected(page)).toHaveCount(0)
        await expect(status(page)).toHaveCount(0)
        await undo(device, page, before)
        await expect(selected(page)).toHaveCount(0)
      } finally { await session.close() }
    })

    test('two selected websites dropped on Remove go together, and undo brings both back', async () => {
      const session = await open(device, 'folders')
      const page = session.page
      try {
        const before = await readGroups(page)
        await select(session, device, ['b', 'd'])
        const drag = await pickUp(session, device, 'd')
        await expect(page.locator('.mnt-drag-float .mnt-carry-count')).toHaveText('2')
        await drag.to(await center(target(page, 'remove')))
        await expect(target(page, 'remove')).toHaveAttribute('data-hot')
        await expect(live(page)).toHaveText('Release to remove 2 websites.')
        await drag.drop()
        await expect.poll(async () => idsOf(await readGroups(page))).toEqual([['a', 'c'], ['w1', 'w2']])
        await expect(page.locator('.undo-toast')).toContainText('Undo')
        await expect(selected(page)).toHaveCount(0)
        await undo(device, page, before)
      } finally { await session.close() }
    })

    test('the keyboard and the menu alone select three websites and move them to another group', async () => {
      const session = await open(device, 'sections')
      const page = session.page
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
      /** Shift+F10 on the website, then the menu item `steps` down from the first. */
      const menu = async (id: string, steps: number, label: string) => {
        await focusLink(page, id)
        await page.keyboard.press('Shift+F10')
        await expect(page.getByRole('menu')).toBeVisible()
        for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowDown')
        await expect(item(page, label)).toBeFocused()
        await page.keyboard.press('Enter')
      }
      try {
        const before = await readGroups(page)
        await menu('a', 3, 'Select')
        await expect(tile(page, 'a').locator('a')).toBeFocused()
        await menu('c', 3, 'Select')
        await menu('a', 3, 'Deselect')
        await expect(selected(page)).toHaveCount(1)
        await menu('a', 3, 'Select')
        await menu('d', 3, 'Select')
        await expect(live(page)).toHaveText('3 selected')
        // Escape clears; selecting again brings the count back.
        await page.keyboard.press('Escape')
        await expect(selected(page)).toHaveCount(0)
        for (const id of ['a', 'c', 'd']) await menu(id, 3, 'Select')
        await expect(status(page)).toContainText('3 selected')

        await menu('c', 2, 'Move 3 websites to…')
        await expect(page.locator('.mnt-placing-banner')).toBeVisible()
        for (let step = 0; step < 12 && await focused() !== 'Place at position 3 in Work'; step++) await page.keyboard.press(step < 1 ? 'ArrowDown' : 'ArrowRight')
        expect(await focused()).toBe('Place at position 3 in Work')
        await page.keyboard.press('Enter')
        await expect.poll(async () => idsOf(await readGroups(page))).toEqual([['b'], ['w1', 'w2', 'a', 'c', 'd']])
        await expect(selected(page)).toHaveCount(0)
        await page.keyboard.press('Control+z')
        await expect.poll(() => readGroups(page)).toEqual(before)
      } finally { await session.close() }
    })
  })
}
