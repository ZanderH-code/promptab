import { test, expect, type Page } from '@playwright/test'
import { seedExistingUser } from './helpers'

type SeedGroup = { id: string; name: string; items: Array<{ id: string; name: string }> }

const defaultGroups: SeedGroup[] = [
  { id: 'a', name: 'First', items: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] },
  { id: 'b', name: 'Second', items: [{ id: 'three', name: 'Three' }] },
]

/** Shows the given groups. `sections` keeps every group under its heading; folders keep extras behind a folder tile. */
async function setup(page: Page, groups: SeedGroup[] = defaultGroups, display?: 'sections' | 'folders') {
  await seedExistingUser(page)
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  await page.evaluate(({ groups, display }) => {
    const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
    const key = 'profiles:v2:generation:' + index.generation
    const snapshot = JSON.parse(localStorage.getItem(key)!)
    const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
    const item = profile.bookmarks.groups[0].items[0]
    if (display) for (const widget of profile.widgets) if (widget.type === 'bookmarks') widget.props = { ...widget.props, groupDisplay: display }
    profile.bookmarks.groups = groups.map(group => ({
      id: group.id, name: group.name, collapsed: false,
      items: group.items.map(entry => ({ ...item, id: entry.id, name: entry.name, builtinName: undefined, builtinGroup: undefined })),
    }))
    localStorage.setItem(key, JSON.stringify(snapshot))
  }, { groups, display })
  await page.reload()
  await expect(page.getByText(groups[0].name, { exact: true })).toBeVisible()
}

/** Opens a group's header menu from the keyboard, as Shift+F10 on the focused header does. */
async function headerMenu(page: Page, name: string) {
  await page.locator('[data-drop-group] > .mnt-group-title').filter({ hasText: name }).focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 20 })
  await page.mouse.up()
}

const boxCenter = async (locator: ReturnType<Page['locator']>) => {
  await locator.scrollIntoViewIfNeeded()
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('mouse drags a bookmark to another group', async ({ page }) => {
  await setup(page, defaultGroups, 'sections')
  const source = page.locator('[data-drop-group="a"] .shortcut').filter({ hasText: 'One' })
  const target = page.locator('[data-drop-group="b"] > .mnt-group-title')
  await drag(page, await boxCenter(source), await boxCenter(target))
  await expect(page.locator('.bookmarks > div').filter({ hasText: 'Second' }).locator('.shortcut').filter({ hasText: 'One' })).toBeVisible()
})

test('dropping a bookmark onto a tile in another group inserts before it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await setup(page, defaultGroups, 'sections')
  const source = page.locator('[data-drop-group="a"] .shortcut').filter({ hasText: 'Two' })
  const target = page.locator('[data-drop-group="b"] .shortcut-wrap').filter({ hasText: 'Three' })
  const from = await boxCenter(source)
  const to = (await target.boundingBox())!
  // Left of the tile's centre, so the drop is a slot before it rather than a merge onto it.
  await drag(page, from, { x: to.x + 2, y: to.y + to.height / 2 })
  const second = page.locator('[data-drop-group="b"]')
  await expect.poll(() => second.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(['two', 'three'])
})

test('dropping on a group header appends after its last tile', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await setup(page, defaultGroups, 'sections')
  const source = page.locator('[data-drop-group="a"] .shortcut').filter({ hasText: 'One' })
  const group = page.locator('[data-drop-group="b"]')
  await drag(page, await boxCenter(source), await boxCenter(group.locator('.mnt-group-title')))
  await expect.poll(() => group.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(['three', 'one'])
})

test('keyboard moves a bookmark to another group and supports undo', async ({ page }) => {
  await setup(page)
  const website = page.getByRole('link', { name: /One/ })
  await website.focus()
  await expect(website).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const moveItem = page.getByRole('menuitem', { name: /Move to|移动到/ })
  await expect(moveItem).toBeFocused()
  // "Move to…" places the website with the arrow keys.
  await page.keyboard.press('Enter')
  await expect(page.locator('.mnt-placing-banner')).toBeVisible()
  // Second shows as a folder: the website goes into it.
  const target = page.getByRole('button', { name: /^(Move into Second|移到Second)$/ })
  for (let step = 0; step < 6 && !await target.evaluate(node => node === document.activeElement); step++) await page.keyboard.press('ArrowRight')
  await expect(target).toBeFocused()
  await page.keyboard.press('Enter')
  const folder = page.locator('button.mnt-folder[data-folder="b"]')
  await expect(folder).toHaveAccessibleName(/Open folder Second with 2 websites|打开文件夹 Second，包含 2 个网站/)
  await expect(folder).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(page.locator('.bookmarks > div').filter({ hasText: 'First' }).locator('.shortcut').filter({ hasText: 'One' })).toBeVisible()
  await page.reload()
  await expect(page.locator('.bookmarks > div').filter({ hasText: 'First' }).locator('.shortcut').filter({ hasText: 'One' })).toBeVisible()
})

test('reorders groups from the header menu, disables the ends and persists', async ({ page }) => {
  await setup(page, defaultGroups, 'sections')
  const order = () => page.locator('.bookmarks [data-drop-group]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-drop-group')))
  const item = (name: 'Move up' | 'Move down') => page.getByRole('menuitem', { name: name === 'Move up' ? /^(Move up|上移)$/ : /^(Move down|下移)$/ })
  await headerMenu(page, 'First')
  await expect(item('Move up')).toBeDisabled()
  await expect(item('Move down')).toBeEnabled()
  await page.keyboard.press('Escape')
  await headerMenu(page, 'Second')
  await expect(item('Move down')).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await expect(item('Move up')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(order).toEqual(['b', 'a'])
  await page.keyboard.press('Control+z')
  await expect.poll(order).toEqual(['a', 'b'])
  await headerMenu(page, 'Second')
  await item('Move up').click()
  await expect.poll(order).toEqual(['b', 'a'])
  await expect.poll(() => page.evaluate(() => {
    const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
    const snapshot = JSON.parse(localStorage.getItem('profiles:v2:generation:' + index.generation)!)
    return snapshot.profiles.profiles[snapshot.profiles.activeProfileId].bookmarks.groups.map((group: { id: string }) => group.id)
  })).toEqual(['b', 'a'])
  await page.reload()
  await expect.poll(order).toEqual(['b', 'a'])
  await headerMenu(page, 'Second')
  await expect(item('Move up')).toBeDisabled()
  await item('Move down').click()
  await expect.poll(order).toEqual(['a', 'b'])
})

test('sorts a group A–Z from the header menu and supports undo', async ({ page }) => {
  await setup(page, [
    { id: 'a', name: 'First', items: [{ id: 'z', name: 'Zebra' }, { id: 'a', name: 'apple' }, { id: 'm', name: 'Banana' }] },
    { id: 'b', name: 'Second', items: [{ id: 'three', name: 'Three' }] },
  ], 'sections')
  const first = page.locator('[data-drop-group="a"]')
  const ids = () => first.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))
  await expect.poll(ids).toEqual(['z', 'a', 'm'])
  await headerMenu(page, 'Second')
  await expect(page.getByRole('menuitem', { name: /^(Sort A–Z|按 A–Z 排序)$/ })).toBeDisabled()
  await page.keyboard.press('Escape')
  await headerMenu(page, 'First')
  await page.getByRole('menuitem', { name: /^(Sort A–Z|按 A–Z 排序)$/ }).click()
  await expect.poll(ids).toEqual(['a', 'm', 'z'])
  await page.keyboard.press('Control+z')
  await expect.poll(ids).toEqual(['z', 'a', 'm'])
})

test('a folder tile menu manages its group, without a collapse that would show nothing', async ({ page }) => {
  await setup(page, defaultGroups, 'folders')
  const folder = page.locator('button.mnt-folder[data-folder="b"]')
  await folder.click({ button: 'right' })
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['重命名', '上移', '下移', '按 A–Z 排序', '全部打开', '添加分组', '删除分组'])
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await page.getByRole('textbox', { name: '分组名称' }).fill('Later')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(folder).toContainText('Later')
  await folder.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除分组' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click()
  await expect(folder).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(folder).toContainText('Later')
})

test('collapse persists across a reload', async ({ page }) => {
  await setup(page, defaultGroups, 'sections')
  await page.getByRole('button', { name: /Collapse Second|收起 Second/ }).click()
  await expect(page.getByText('Three', { exact: true })).toBeHidden()
  await expect.poll(() => page.evaluate(() => {
    const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
    const snapshot = JSON.parse(localStorage.getItem('profiles:v2:generation:' + index.generation)!)
    return snapshot.profiles.profiles[snapshot.profiles.activeProfileId].bookmarks.groups.find((group: { id: string }) => group.id === 'b').collapsed
  })).toBe(true)
  await page.reload()
  await expect(page.locator('.clock')).toBeVisible()
  await expect(page.getByText('Three', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: /Expand Second|展开 Second/ }).click()
  await expect(page.getByText('Three', { exact: true })).toBeVisible()
})
