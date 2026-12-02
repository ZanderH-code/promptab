import { expect, test, type Locator, type Page } from '@playwright/test'
import { center, launchExtension, openApp, readGroups, seedGroups, seedSettings, tile, type ExtensionSession, type SeedGroup, type StoredGroup } from './extension-fixture'

declare const chrome: {
  storage: { local: { get(keys: null): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> } }
}

test.describe.configure({ timeout: 90_000 })

type Device = { name: string; viewport: { width: number; height: number }; touch: boolean }
const devices: Device[] = [
  { name: 'desktop', viewport: { width: 1366, height: 900 }, touch: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, touch: true },
]
const groups: SeedGroup[] = [
  { id: 'desk', name: 'Desktop', items: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() })) },
  { id: 'work', name: 'Work', items: ['w1', 'w2'].map(id => ({ id, name: id.toUpperCase() })) },
]
const ids = (stored: StoredGroup[]) => stored.map(group => group.items.map(item => item.id))
const placing = (page: Page) => page.locator('.mnt-placing')
const banner = (page: Page) => page.locator('.mnt-placing-banner')
const header = (page: Page, group: string) => page.locator(`[data-drop-group="${group}"] > .mnt-group-title`)

async function open(device: Device, display: 'folders' | 'sections' = 'folders') {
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

/** Opens a menu the way the device does: a right click, or a finger held still for half a second. */
async function menuOn(session: ExtensionSession, device: Device, target: Locator) {
  const page = session.page
  if (device.touch) {
    const cdp = await session.context.newCDPSession(page)
    const at = await center(target)
    const point = [{ x: Math.round(at.x), y: Math.round(at.y), id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point })
    await page.waitForTimeout(650)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else await target.click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
}
const press = (device: Device, target: Locator) => device.touch ? target.tap() : target.click()
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name })

/** Undo from the toast puts every group back exactly as it was. */
async function undoRestores(device: Device, page: Page, before: StoredGroup[]) {
  await press(device, page.locator('.undo-toast').getByRole('button'))
  await expect.poll(() => readGroups(page)).toEqual(before)
}

for (const device of devices) {
  test(`${device.name}: taps alone reorder, move into a folder, move to another group and remove`, async () => {
    const session = await open(device)
    const page = session.page
    try {
      const before = await readGroups(page)
      await menuOn(session, device, tile(page, 'a').locator('a'))
      await press(device, item(page, 'Move to…'))
      await expect(placing(page).getByText('Tap where to place it')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Place at position 1' })).toBeFocused()
      await press(device, page.getByRole('button', { name: 'Place at position 3' }))
      await expect(placing(page)).toHaveCount(0)
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['b', 'c', 'a', 'd'], ['w1', 'w2']])
      await expect(tile(page, 'a').locator('a')).toBeFocused()
      await undoRestores(device, page, before)

      await menuOn(session, device, tile(page, 'b').locator('a'))
      await press(device, item(page, 'Move to…'))
      await press(device, page.getByRole('button', { name: 'Move into Work' }))
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['a', 'c', 'd'], ['w1', 'w2', 'b']])
      await expect(page.locator('button.mnt-folder[data-folder="work"]')).toBeFocused()
      await undoRestores(device, page, before)

      // Cancel leaves everything where it was.
      await menuOn(session, device, tile(page, 'c').locator('a'))
      await press(device, item(page, 'Move to…'))
      await press(device, placing(page).getByRole('button', { name: 'Cancel' }))
      await expect(placing(page)).toHaveCount(0)
      await expect(tile(page, 'c').locator('a')).toBeFocused()
      expect(await readGroups(page)).toEqual(before)

      await menuOn(session, device, tile(page, 'd').locator('a'))
      await expect(item(page, 'Remove')).toHaveAttribute('data-danger')
      await press(device, item(page, 'Remove'))
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['a', 'b', 'c'], ['w1', 'w2']])
      await undoRestores(device, page, before)
    } finally { await session.close() }

    const sections = await open(device, 'sections')
    try {
      const sectionPage = sections.page
      const before = await readGroups(sectionPage)
      await menuOn(sections, device, tile(sectionPage, 'c').locator('a'))
      await press(device, item(sectionPage, 'Move to…'))
      await press(device, sectionPage.getByRole('button', { name: 'Place at position 2 in Work' }))
      await expect.poll(async () => ids(await readGroups(sectionPage))).toEqual([['a', 'b', 'd'], ['w1', 'c', 'w2']])
      await expect(tile(sectionPage, 'c').locator('a')).toBeFocused()
      await undoRestores(device, sectionPage, before)
      // A group's header takes the websites to its end.
      await menuOn(sections, device, tile(sectionPage, 'a').locator('a'))
      await press(device, item(sectionPage, 'Move to…'))
      await press(device, sectionPage.getByRole('button', { name: 'Place at the end of Work' }))
      await expect.poll(async () => ids(await readGroups(sectionPage))).toEqual([['b', 'c', 'd'], ['w1', 'w2', 'a']])
      await undoRestores(device, sectionPage, before)
    } finally { await sections.close() }
  })

  test(`${device.name}: the keyboard alone does the same through Shift+F10`, async () => {
    const session = await open(device)
    const page = session.page
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
    /** Opens the website's menu and starts "Move to…" from the keyboard. */
    const moveTo = async (id: string) => {
      await tile(page, id).locator('a').focus()
      await page.keyboard.press('Shift+F10')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await expect(item(page, 'Move to…')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(banner(page)).toBeVisible()
    }
    const arrowTo = async (key: 'ArrowRight' | 'ArrowDown', label: string) => {
      for (let step = 0; step < 12 && await focused() !== label; step++) await page.keyboard.press(key)
      expect(await focused()).toBe(label)
    }
    const undo = async (before: StoredGroup[]) => {
      await page.keyboard.press('Control+z')
      await expect.poll(() => readGroups(page)).toEqual(before)
    }
    try {
      const before = await readGroups(page)
      await moveTo('a')
      expect(await focused()).toBe('Place at position 1')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      expect(await focused()).toBe('Place at position 3')
      await page.keyboard.press('Enter')
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['b', 'c', 'a', 'd'], ['w1', 'w2']])
      await expect(tile(page, 'a').locator('a')).toBeFocused()
      await undo(before)

      await moveTo('b')
      await arrowTo('ArrowRight', 'Move into Work')
      await page.keyboard.press('Enter')
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['a', 'c', 'd'], ['w1', 'w2', 'b']])
      await undo(before)

      // Escape cancels and gives focus back to the website.
      await moveTo('c')
      await page.keyboard.press('Escape')
      await expect(placing(page)).toHaveCount(0)
      await expect(tile(page, 'c').locator('a')).toBeFocused()

      await tile(page, 'd').locator('a').focus()
      await page.keyboard.press('Shift+F10')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press('End')
      await expect(item(page, 'Remove')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect.poll(async () => ids(await readGroups(page))).toEqual([['a', 'b', 'c'], ['w1', 'w2']])
      await undo(before)
    } finally { await session.close() }

    const sections = await open(device, 'sections')
    try {
      const sectionPage = sections.page
      const before = await readGroups(sectionPage)
      await tile(sectionPage, 'c').locator('a').focus()
      await sectionPage.keyboard.press('Shift+F10')
      await expect(sectionPage.getByRole('menu')).toBeVisible()
      await sectionPage.keyboard.press('ArrowDown')
      await sectionPage.keyboard.press('ArrowDown')
      await sectionPage.keyboard.press('Enter')
      await expect(banner(sectionPage)).toBeVisible()
      const label = () => sectionPage.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
      for (let step = 0; step < 12 && await label() !== 'Place at position 2 in Work'; step++) await sectionPage.keyboard.press(step < 1 ? 'ArrowDown' : 'ArrowRight')
      expect(await label()).toBe('Place at position 2 in Work')
      await sectionPage.keyboard.press('Enter')
      await expect.poll(async () => ids(await readGroups(sectionPage))).toEqual([['a', 'b', 'd'], ['w1', 'c', 'w2']])
      await sectionPage.keyboard.press('Control+z')
      await expect.poll(() => readGroups(sectionPage)).toEqual(before)
    } finally { await sections.close() }
  })

  test(`${device.name}: the group header menu renames, reorders, sorts and deletes, each undoable`, async () => {
    const session = await open(device, 'sections')
    const page = session.page
    try {
      await seedGroups(page, [
        { id: 'desk', name: 'Desktop', items: [{ id: 'z', name: 'Zebra' }, { id: 'p', name: 'apple' }, { id: 'm', name: 'Banana' }] },
        { id: 'work', name: 'Work', items: [{ id: 'w1', name: 'W1' }] },
      ])
      const before = await readGroups(page)
      const order = async () => (await readGroups(page)).map(group => group.id)

      await menuOn(session, device, header(page, 'desk'))
      await expect(item(page, 'Move up')).toBeDisabled()
      await expect(item(page, 'Delete group')).toHaveAttribute('data-danger')
      await press(device, item(page, 'Rename'))
      const name = page.getByRole('dialog').getByRole('textbox', { name: 'Group name' })
      await name.fill('Home')
      await press(device, page.getByRole('dialog').getByRole('button', { name: 'Save' }))
      await expect.poll(async () => (await readGroups(page))[0].name).toBe('Home')
      await undoRestores(device, page, before)

      await menuOn(session, device, header(page, 'desk'))
      await press(device, item(page, 'Move down'))
      await expect.poll(order).toEqual(['work', 'desk'])
      await undoRestores(device, page, before)
      await menuOn(session, device, header(page, 'work'))
      await expect(item(page, 'Move down')).toBeDisabled()
      await press(device, item(page, 'Move up'))
      await expect.poll(order).toEqual(['work', 'desk'])
      await undoRestores(device, page, before)

      await menuOn(session, device, header(page, 'work'))
      await expect(item(page, 'Sort A–Z')).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await menuOn(session, device, header(page, 'desk'))
      await press(device, item(page, 'Sort A–Z'))
      await expect.poll(async () => ids(await readGroups(page))[0]).toEqual(['p', 'm', 'z'])
      await undoRestores(device, page, before)

      await menuOn(session, device, header(page, 'desk'))
      await press(device, item(page, 'Collapse'))
      await expect.poll(async () => (await readGroups(page))[0].collapsed).toBe(true)
      await undoRestores(device, page, before)

      await menuOn(session, device, header(page, 'work'))
      await press(device, item(page, 'Delete group'))
      await press(device, page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }))
      await expect.poll(order).toEqual(['desk'])
      await undoRestores(device, page, before)
    } finally { await session.close() }
  })
}

test('desktop: placing keeps Tab and right clicks to itself, and a menu dialog gives focus back', async () => {
  const device = devices[0]
  const session = await open(device, 'sections')
  const page = session.page
  const label = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
  const moveTo = async (id: string) => {
    await tile(page, id).locator('a').focus()
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(item(page, 'Move to…')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(banner(page)).toBeVisible()
  }
  try {
    const before = await readGroups(page)
    await moveTo('a')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    expect(await label()).toBe('Place at position 3 in Desktop')
    // Tab only walks between the current marker and Cancel.
    await page.keyboard.press('Tab')
    await expect(banner(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Tab')
    expect(await label()).toBe('Place at position 3 in Desktop')
    await page.keyboard.press('Shift+Tab')
    await expect(banner(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    expect(await label()).toBe('Place at position 3 in Desktop')
    // Enter on something outside the placing UI never drops the website.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await page.waitForTimeout(300)
    expect(await readGroups(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect(placing(page)).toHaveCount(0)

    // A right click while placing cancels it, and opens no menu.
    await moveTo('b')
    await page.mouse.click(5, 5, { button: 'right' })
    await expect(placing(page)).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect(await readGroups(page)).toEqual(before)

    // Cancelling a dialog opened from the group menu gives focus back to the group heading.
    for (const name of ['Rename', 'Delete group']) {
      await header(page, 'work').focus()
      const opener = await label()
      await page.keyboard.press('Shift+F10')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press(name === 'Rename' ? 'Home' : 'End')
      await expect(item(page, name)).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(await label()).toBe(opener)
      expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
    }
  } finally { await session.close() }
})

test('desktop and phone: page background menu opens via Shift+F10 and touch long-press, and restores hidden group titles', async () => {
  const desktop = await open(devices[0], 'sections')
  try {
    const page = desktop.page
    // Hide group titles and collapse the first group: items must stay visible and Show group titles must appear in the page menu.
    await page.evaluate(async () => {
      const all = await chrome.storage.local.get(null)
      const index = JSON.parse(String(all['profiles:v2:index']))
      const key = `profiles:v2:generation:${index.generation}`
      const snapshot = JSON.parse(String(all[key]))
      const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
      for (const widget of profile.widgets) if (widget.type === 'bookmarks') widget.props = { ...widget.props, showGroupTitles: false }
      profile.bookmarks.groups[0].collapsed = true
      await chrome.storage.local.set({ [key]: JSON.stringify(snapshot) })
    })
    await page.reload()
    await expect(tile(page, 'a')).toBeVisible()
    await expect(header(page, 'desk')).toHaveCount(0)

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(item(page, 'Add group')).toBeVisible()
    await expect(item(page, 'Show group titles')).toBeVisible()
    await item(page, 'Show group titles').click()
    await expect(header(page, 'desk')).toBeVisible()
    // Undo restores hidden group titles.
    await page.locator('.undo-toast').getByRole('button').click()
    await expect(header(page, 'desk')).toHaveCount(0)
  } finally { await desktop.close() }

  const phone = await open(devices[1], 'sections')
  try {
    const page = phone.page
    const cdp = await phone.context.newCDPSession(page)
    const point = [{ x: 12, y: 12, id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point })
    await page.waitForTimeout(550)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(item(page, 'Add group')).toBeVisible()
    await expect(item(page, 'Add website')).toBeVisible()
  } finally { await phone.close() }
})
