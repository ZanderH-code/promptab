import { test, expect, type Page } from '@playwright/test'
import { seedExistingUser } from './helpers'

const groups = [
  { id: 'a', name: 'First', items: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] },
  { id: 'b', name: 'Second', items: [{ id: 'three', name: 'Three' }] },
]

/** Default folder display: the first group is the page's grid, the second a folder tile. */
async function setup(page: Page) {
  await seedExistingUser(page)
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  await page.evaluate(groups => {
    const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
    const key = 'profiles:v2:generation:' + index.generation
    const snapshot = JSON.parse(localStorage.getItem(key)!)
    const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
    const item = profile.bookmarks.groups[0].items[0]
    profile.bookmarks.groups = groups.map(group => ({
      id: group.id, name: group.name, collapsed: false,
      items: group.items.map(entry => ({ ...item, id: entry.id, name: entry.name, builtinName: undefined, builtinGroup: undefined })),
    }))
    localStorage.setItem(key, JSON.stringify(snapshot))
  }, groups)
  await page.reload()
  await expect(pageGroup(page)).toHaveText('First')
}

const pageGroup = (page: Page) => page.locator('.mnt-group-title .mnt-group-name').first()
const folder = (page: Page, name: string) => page.locator(`button.mnt-folder[title="${name}"]`)
const moveUp = (page: Page) => page.getByRole('menuitem', { name: /^(Move up|上移)$/ })

async function longPress(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(x), y: Math.round(y) }] })
  await page.waitForTimeout(700)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
async function longPressOn(page: Page, selector: ReturnType<Page['locator']>) {
  const box = (await selector.boundingBox())!
  await longPress(page, box.x + box.width / 2, box.y + box.height / 2)
}

test('desktop: a folder moves up past the page grid from its menu, and undo puts it back', async ({ page }) => {
  await setup(page)
  await folder(page, 'Second').click({ button: 'right' })
  await moveUp(page).click()
  await expect(pageGroup(page)).toHaveText('Second')
  await expect(folder(page, 'First')).toBeVisible()
  await expect(page.locator('.bookmarks .shortcut').filter({ hasText: 'Three' })).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(pageGroup(page)).toHaveText('First')
  await expect(folder(page, 'Second')).toBeVisible()
  await page.reload()
  await expect(pageGroup(page)).toHaveText('First')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('a long-pressed folder moves up, and the heading button adds a group', async ({ page }) => {
    await setup(page)
    await longPressOn(page, folder(page, 'Second'))
    await moveUp(page).tap()
    await expect(pageGroup(page)).toHaveText('Second')

    const more = page.locator('.mnt-group-title .mnt-group-more')
    await expect(more).toBeVisible()
    await more.tap()
    await page.getByRole('menuitem', { name: /^(Add group|添加分组)$/ }).tap()
    await page.getByRole('dialog').locator('input').fill('Work')
    await page.keyboard.press('Enter')
    await expect(folder(page, 'Work')).toBeVisible()
  })

  test('a long press on the undo notice never opens the page menu', async ({ page }) => {
    await setup(page)
    await longPressOn(page, folder(page, 'Second'))
    await moveUp(page).tap()
    const toast = page.locator('.undo-toast')
    await expect(toast).toBeVisible()
    const box = (await toast.boundingBox())!
    await longPress(page, box.x + 8, box.y + box.height / 2)
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  test('first run: a hint names the long press until a website menu opens, and every target is 44 px', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('a.mnt-link').first()).toBeVisible()
    const hint = page.locator('.mnt-touch-hint')
    await expect(hint).toBeVisible()
    // The hint sits under the grid: it never pushes a website below the fold.
    const tilesAbove = () => page.evaluate(() => [...document.querySelectorAll('a.mnt-link')].filter(link => link.getBoundingClientRect().bottom <= innerHeight).length)
    expect(await tilesAbove()).toBe(await page.locator('a.mnt-link').count())
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('a[href], button, input:not([type=hidden]), select, textarea, [role=button]')].filter(node => {
      const rect = node.getBoundingClientRect()
      if (!rect.width || !rect.height || getComputedStyle(node).visibility === 'hidden' || getComputedStyle(node).pointerEvents === 'none') return false
      const y = rect.y + rect.height / 2
      if (y < 0 || y > innerHeight) return rect.width < 44 || rect.height < 44
      const hit = document.elementFromPoint(Math.min(rect.x + rect.width / 2, innerWidth - 1), y)
      return !!hit && (node.contains(hit) || hit.contains(node)) && (rect.width < 44 || rect.height < 44)
    }).map(node => `${node.className || node.tagName} ${Math.round(node.getBoundingClientRect().width)}x${Math.round(node.getBoundingClientRect().height)}`))
    expect(small).toEqual([])

    await longPressOn(page, page.locator('a.mnt-link').first())
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(hint).toHaveCount(0)
    await page.reload()
    await expect(page.locator('a.mnt-link').first()).toBeVisible()
    await expect(page.locator('.mnt-touch-hint')).toHaveCount(0)
  })
})
