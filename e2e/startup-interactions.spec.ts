import { test, expect } from '@playwright/test'
import { seedExistingUser } from './helpers'

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test(`the website editor stays lazy and loading it preserves the desktop at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.stack ?? error.message))
    const scripts: string[] = []
    page.on('request', request => { if (request.resourceType() === 'script') scripts.push(request.url()) })
    await seedExistingUser(page, { language: 'en' })
    await page.goto('/')
    await expect(page.locator('.shortcut').first()).toBeVisible()
    await page.evaluate(() => {
      const index = JSON.parse(localStorage.getItem('profiles:v2:index')!)
      const key = `profiles:v2:generation:${index.generation}`
      const snapshot = JSON.parse(localStorage.getItem(key)!)
      const profile = snapshot.profiles.profiles[snapshot.profiles.activeProfileId]
      const item = profile.bookmarks.groups[0].items[0]
      profile.bookmarks.groups[0].items = [
        { ...item, id: 'one', name: 'One', builtinName: undefined, builtinGroup: undefined },
        { ...item, id: 'two', name: 'Two', builtinName: undefined, builtinGroup: undefined },
      ]
      localStorage.setItem(key, JSON.stringify(snapshot))
    })
    await page.reload()
    await page.waitForLoadState('networkidle')
    // Restrict this assertion to interaction errors; the web preview has a pre-existing sync startup error.
    errors.length = 0
    // The editor is not in the startup bundle; a menu action is the first thing that asks for it.
    expect(scripts.some(url => /ShortcutEditor/.test(url))).toBe(false)
    // The editor's preview renders its own `.bookmarks` and `.shortcut-wrap`; the grid is the one taking drags.
    const one = page.locator('.bookmarks[data-display-drag] .shortcut-wrap').filter({ hasText: 'One' })
    const linkBefore = (await one.locator('.shortcut').boundingBox())!

    // Hold the editor download: the normal grid must remain in place while it loads.
    let requested = false
    let release!: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    await page.route('**/ShortcutEditor-*.js', async route => {
      requested = true
      await ready
      await route.continue()
    })
    await one.locator('.shortcut').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit website' }).click()
    await expect.poll(() => requested).toBe(true)
    await expect(one.locator('.shortcut')).toBeVisible()
    const pending = (await one.locator('.shortcut').boundingBox())!
    const pendingClockY = (await page.locator('.clock').boundingBox())!.y
    release()
    await expect(page.locator('.shortcut-editor')).toBeVisible()
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('One')
    const loaded = (await one.locator('.shortcut').boundingBox())!
    // The modal may remove a scrollbar, so compare size, not the horizontal offset.
    for (const dimension of ['width', 'height'] as const) {
      expect(Math.abs(pending[dimension] - loaded[dimension])).toBeLessThan(2)
      expect(Math.abs(linkBefore[dimension] - loaded[dimension])).toBeLessThan(2)
    }
    expect(Math.abs(pendingClockY - (await page.locator('.clock').boundingBox())!.y)).toBeLessThan(2)
    await expect(page.locator('.clock')).toBeVisible()
    await page.locator('.editor-close').click()
    expect(scripts.some(url => /ShortcutEditor-/.test(url))).toBe(true)
    expect(errors).toEqual([])
  })
}
