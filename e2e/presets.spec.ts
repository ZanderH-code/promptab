import { test, expect, type Page } from '@playwright/test'
import { openTab, seedExistingUser } from './helpers'

/** Deterministic gradient wallpaper so wallpaper-dependent presets (Glass) show their material. */
async function gradientWallpaper(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 400
    const ctx = canvas.getContext('2d')!
    const fill = ctx.createLinearGradient(0, 0, 640, 400)
    fill.addColorStop(0, '#ff7a59')
    fill.addColorStop(0.5, '#7b4dff')
    fill.addColorStop(1, '#17c3b2')
    ctx.fillStyle = fill
    ctx.fillRect(0, 0, 640, 400)
    return canvas.toDataURL('image/png')
  })
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

const presets = [
  ['tide', '夜潮'], ['paper', '纸本'], ['graphite', '石墨'], ['mist', '雾蓝'], ['moss', '青苔'],
  ['dusk', '暮色'], ['terminal', '终端'], ['glass', '玻璃'], ['contrast', '高对比'],
] as const

test.beforeEach(async ({ page }) => {
  await seedExistingUser(page)
  await page.clock.install({ time: new Date('2026-10-31T10:24:00Z') })
  await page.route('**/favicon.ico', route => route.abort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
})

for (const [id, name] of presets) {
  test(`preset baseline ${id} 1440x900`, async ({ page }) => {
    await page.locator('.settings-button').click()
    await openTab(page, 'appearance')
    const preset = page.getByRole('button', { name, exact: true })
    await preset.click()
    await expect(preset).toHaveAttribute('aria-pressed', 'true')
    if (id === 'glass') {
      await openTab(page, 'background')
      await page.getByRole('radio', { name: '图片', exact: true }).click()
      await page.locator('[data-anchor="background"] input[type=file]').first().setInputFiles({ name: 'wallpaper.png', mimeType: 'image/png', buffer: await gradientWallpaper(page) })
      await expect(page.locator('.wallpaper-image')).toHaveCount(1)
    }
    await page.getByRole('button', { name: '关闭设置' }).click()
    await expect(page).toHaveScreenshot(`preset-${id}-1440x900.png`, { fullPage: true })
  })
}

for (const language of ['zh-CN', 'en'] as const) {
  test(`selected settings tab stays visible after search at 420px (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 800 })
    await page.locator('.settings-button').click()
    if (language === 'en') {
      await openTab(page, 'about')
      await page.getByRole('combobox', { name: '语言', exact: true }).click()
      await page.getByRole('option', { name: 'English', exact: true }).click()
      // openTab reads html[lang]; wait for the switch instead of racing it.
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    }
    await openTab(page, 'ai')
    const search = page.getByRole('searchbox', { name: language === 'en' ? 'Search settings' : '搜索设置' })
    await search.fill('color')
    await search.fill('')
    const tab = page.getByRole('tab', { selected: true })
    await expect(tab).toHaveText(language === 'en' ? 'AI Studio' : 'AI 改版')
    await expect.poll(() => tab.evaluate(element => {
      const tablist = element.closest('[role=tablist]')!
      const parent = tablist.getBoundingClientRect()
      const bounds = element.getBoundingClientRect()
      return tablist.querySelectorAll('[role=tab]').length === 3 &&
        bounds.width > 0 && bounds.height > 0 && bounds.left >= parent.left - 1 && bounds.right <= parent.right + 1
    })).toBe(true)
  })
}

test('settings drawer fills a 400px viewport and supports keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 })
  const opener = page.locator('.settings-button')
  await opener.click()
  const drawer = page.getByRole('dialog')
  // The panel slides in; measure where it comes to rest.
  await drawer.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  const bounds = await drawer.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(400)
  expect(bounds!.width).toBeGreaterThanOrEqual(380)

  const aiTab = page.getByRole('tab', { name: 'AI 改版', exact: true })
  await aiTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: '画布与组件', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('undo toast uses theme tokens and undoes the last change', async ({ page }) => {
  await page.locator('.settings-button').click()
  await openTab(page, 'appearance')
  await page.getByRole('button', { name: '纸本', exact: true }).click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  const toast = page.locator('.undo-toast')
  await expect(toast).toBeAttached()
  await toast.evaluate(el => el.setAttribute('data-shot', ''))
  await expect(toast).toHaveScreenshot('undo-toast.png')
  await toast.getByRole('button', { name: '撤销' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})
