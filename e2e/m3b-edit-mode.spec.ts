import { test, expect } from '@playwright/test'

// These tests read the Chinese UI that a fresh profile gets on a Chinese browser.
test.use({ locale: 'zh-CN' })

test('the fresh desktop stays as it is when E is pressed: there is no edit mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.install({ time: new Date('2026-10-31T10:24:00Z') })
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  await expect(page.locator('.onboarding-card')).toBeVisible()
  await expect(page.locator('.bookmarks .shortcuts-heading')).toHaveCount(1)
  await expect(page.locator('.bookmarks .add-shortcut')).toHaveCount(1)
  await expect(page.locator('.shortcut')).toHaveCount(8)
  await expect(page.locator('.onboarding-actions button[data-primary]')).toHaveText('用 AI 创建')
  await expect(page.locator('.onboarding-actions button').filter({ hasText: '添加网站' })).not.toHaveAttribute('data-primary')

  // E used to enter a separate editing mode. Nothing on the page changes now.
  const before = await page.locator('.bookmarks').innerHTML()
  await page.locator('.settings-button').focus()
  await page.keyboard.press('e')
  await expect(page.getByRole('navigation', { name: 'Desktop editing tools' })).toHaveCount(0)
  await expect.poll(() => page.locator('.bookmarks').innerHTML()).toBe(before)
  await expect(page.locator('.bookmarks')).not.toHaveAttribute('aria-busy')

  // Settings offers no button that sends the page into another mode either.
  await page.getByRole('button', { name: '设置' }).click()
  await page.locator('#workbench-pane').getByRole('tab', { name: '画布与组件', exact: true }).click()
  await expect(page.locator('#workbench-pane').getByRole('button', { name: '编辑网站', exact: true })).toHaveCount(0)
  await expect(page.locator('.bookmarks .add-shortcut')).toHaveCount(1)
})

test('onboarding card disappears after the user chooses an action', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.onboarding-card')).toBeVisible()
  await page.getByRole('button', { name: '选择主题' }).click()
  // The card stays while the theme is being chosen and goes once Settings closes.
  await expect(page.locator('#workbench-pane')).toBeVisible()
  await page.getByRole('button', { name: '关闭设置' }).click()
  await expect(page.locator('.onboarding-card')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.onboarding-card')).toHaveCount(0)
})
