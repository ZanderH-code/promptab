import { test, expect, type Page } from '@playwright/test'
import { seedExistingUser } from './helpers'

type SeedGroup = { id: string; name: string; items: Array<{ id: string; name: string }> }

const defaultGroups: SeedGroup[] = [
  { id: 'a', name: 'First', items: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] },
  { id: 'b', name: 'Second', items: [{ id: 'three', name: 'Three' }] },
]

async function enterEditMode(page: Page) {
  await page.locator('.app').click({ position: { x: 10, y: 10 } })
  await page.keyboard.press('e')
  await expect(page.locator('.drag-handle').first()).toBeEnabled()
}

/** Edit mode unless a group display is given, which the page then shows without entering it. */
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
  if (!display) await enterEditMode(page)
}

/** Opens a group's header menu from the keyboard, as Shift+F10 on the focused header does. */
async function headerMenu(page: Page, name: string) {
  await page.locator('[data-drop-group] > .mnt-group-title').filter({ hasText: name }).focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
}

test('mouse drags a bookmark to another group', async ({ page }) => {
  await setup(page)
  const source = page.locator('.shortcut-wrap').filter({ hasText: 'One' }).locator('.drag-handle')
  const target = page.locator('.shortcut-wrap').filter({ hasText: 'Three' })
  await source.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const from = (await source.boundingBox())!, to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
  await expect(page.locator('.bookmarks > div').filter({ hasText: 'Second' }).locator('.shortcut').filter({ hasText: 'One' })).toBeVisible()
})

test('dropping a bookmark onto a tile in another group inserts before it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await setup(page)
  const source = page.locator('.shortcut-wrap').filter({ hasText: 'Two' }).locator('.drag-handle')
  const target = page.locator('[data-drop-group="b"] .shortcut-wrap').filter({ hasText: 'Three' })
  await source.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const from = (await source.boundingBox())!, to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
  const second = page.locator('[data-drop-group="b"]')
  await expect.poll(() => second.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(['two', 'three'])
})

test('dropping on a group area appends after its last tile', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await setup(page)
  const source = page.locator('.shortcut-wrap').filter({ hasText: 'One' }).locator('.drag-handle')
  const group = page.locator('[data-drop-group="b"]')
  await source.scrollIntoViewIfNeeded()
  const from = (await source.boundingBox())!, header = (await group.locator('.mnt-group-title').boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  // The header is the group's own drop area, not a tile, so the drop appends.
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2, { steps: 20 })
  await page.mouse.up()
  await expect.poll(() => group.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(['three', 'one'])
})

test('reorders groups with the header buttons, disables the ends and persists', async ({ page }) => {
  await setup(page)
  const order = () => page.locator('.bookmarks [data-drop-group]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-drop-group')))
  const moveFirstUp = page.getByRole('button', { name: /Move First up|上移 First/ })
  const moveFirstDown = page.getByRole('button', { name: /Move First down|下移 First/ })
  const moveSecondUp = page.getByRole('button', { name: /Move Second up|上移 Second/ })
  const moveSecondDown = page.getByRole('button', { name: /Move Second down|下移 Second/ })
  await expect(moveFirstUp).toBeDisabled()
  await expect(moveSecondDown).toBeDisabled()
  await expect(moveFirstDown).toBeEnabled()
  await expect(moveSecondUp).toBeEnabled()
  await moveSecondUp.click()
  await expect.poll(order).toEqual(['b', 'a'])
  await expect(moveSecondUp).toBeDisabled()
  await expect(moveSecondDown).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect.poll(order).toEqual(['a', 'b'])
  await moveSecondUp.click()
  await expect.poll(order).toEqual(['b', 'a'])
  // The reorder is saved asynchronously; reload only once it is in storage.
  await expect.poll(() => page.evaluate(() => {
    const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
    const snapshot = JSON.parse(localStorage.getItem('profiles:v2:generation:' + index.generation)!)
    return snapshot.profiles.profiles[snapshot.profiles.activeProfileId].bookmarks.groups.map((group: { id: string }) => group.id)
  })).toEqual(['b', 'a'])
  await page.reload()
  await expect(page.locator('.clock')).toBeVisible()
  await enterEditMode(page)
  await expect.poll(order).toEqual(['b', 'a'])
  await moveSecondDown.click()
  await expect.poll(order).toEqual(['a', 'b'])
})

test('sorts a group A–Z from the header and supports undo', async ({ page }) => {
  await setup(page, [
    { id: 'a', name: 'First', items: [{ id: 'z', name: 'Zebra' }, { id: 'a', name: 'apple' }, { id: 'm', name: 'Banana' }] },
    { id: 'b', name: 'Second', items: [{ id: 'three', name: 'Three' }] },
  ])
  const first = page.locator('[data-drop-group="a"]')
  const ids = () => first.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))
  await expect.poll(ids).toEqual(['z', 'a', 'm'])
  const sortFirst = page.getByRole('button', { name: /Sort First A–Z|将 First 按 A–Z 排序/ })
  await expect(sortFirst).toBeEnabled()
  await expect(page.getByRole('button', { name: /Sort Second A–Z|将 Second 按 A–Z 排序/ })).toBeDisabled()
  await sortFirst.click()
  await expect.poll(ids).toEqual(['a', 'm', 'z'])
  await page.keyboard.press('Control+z')
  await expect.poll(ids).toEqual(['z', 'a', 'm'])
})

test('keyboard reorders a bookmark within its group', async ({ page }) => {
  await setup(page)
  await page.addStyleTag({ content: '[data-drop-group="a"] .grid { display: flex; flex-direction: column; align-items: center; }' })
  const source = page.locator('.shortcut-wrap').filter({ hasText: 'One' }).locator('.drag-handle')
  const firstGroup = page.locator('.bookmarks > div').filter({ hasText: 'First' })
  await expect(source).toBeEnabled()
  await source.focus()
  await expect(source).toBeFocused()
  const announcement = page.locator('[id^="DndLiveRegion"]')
  await page.keyboard.press('Space')
  await expect(announcement).toContainText('Draggable item one was moved over droppable area one.')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await page.keyboard.press('ArrowDown')
  await expect(announcement).toContainText('Draggable item one was moved over droppable area two.')
  await page.keyboard.press('Enter')
  await expect.poll(() => firstGroup.locator('[data-sortable-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-sortable-id')))).toEqual(['two', 'one'])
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
  // "Move to…" leaves edit mode and places the website with the arrow keys.
  await page.keyboard.press('Enter')
  await expect(page.locator('.mnt-placing-banner')).toBeVisible()
  await expect(page.locator('.drag-handle')).toHaveCount(0)
  // Out of edit mode, Second shows as a folder: the website goes into it.
  const target = page.getByRole('button', { name: /^(Move into Second|移到Second)$/ })
  for (let step = 0; step < 6 && !await target.evaluate(node => node === document.activeElement); step++) await page.keyboard.press('ArrowRight')
  await expect(target).toBeFocused()
  await page.keyboard.press('Enter')
  const folder = page.locator('button.mnt-folder[data-folder="b"]')
  await expect(folder).toHaveAccessibleName(/Open folder Second with 2 websites|打开分组 Second，包含 2 个网站/)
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
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['重命名', '上移', '下移', '按 A–Z 排序', '全部打开', '删除分组'])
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

test('collapse persists and batch move and delete can be undone', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: /Collapse Second|收起 Second/ }).click()
  await expect(page.getByText('Three', { exact: true })).toBeHidden()
  await page.reload()
  // Collapsed remains stored for edit mode, but display mode opens the group as a folder.
  const folder = page.locator('button.mnt-folder[data-folder="b"]')
  await expect(folder).toBeVisible()
  await folder.click()
  await expect(page.getByRole('dialog', { name: 'Second' }).getByText('Three', { exact: true })).toBeVisible()
  await page.getByRole('dialog', { name: 'Second' }).getByRole('button', { name: /Close folder|关闭文件夹/ }).click()
  await page.keyboard.press('e')
  await expect(page.getByText('Three', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: /Expand Second|展开 Second/ }).click()
  await page.getByRole('checkbox', { name: /Select One|选择 One/ }).check()
  await page.getByRole('checkbox', { name: /Select Two|选择 Two/ }).check()
  await page.getByRole('combobox', { name: /Move selected to group|移动所选项目到分组/ }).selectOption('b')
  await expect(page.locator('.bookmarks > div').filter({ hasText: 'Second' }).locator('.shortcut')).toHaveCount(3)
  await page.getByRole('checkbox', { name: /Select One|选择 One/ }).check()
  await page.getByRole('checkbox', { name: /Select Two|选择 Two/ }).check()
  await page.getByRole('button', { name: /Delete selected|删除所选/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Delete|删除/, exact: true }).click()
  await expect(page.getByText('One', { exact: true })).toBeHidden()
  await page.keyboard.press('Control+z')
  await expect(page.getByText('One', { exact: true })).toBeVisible()
})
