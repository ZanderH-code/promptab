import { test, expect } from '@playwright/test'
import { launchExtension, seedSettings } from './extension-fixture'

for (const [locale, lang, restoreLabel] of [['en-US', 'en', 'Restore from backup'], ['zh-CN', 'zh-CN', '从备份恢复']] as const) {
  test(`a fresh extension install opens in the browser language (${locale})`, async () => {
    const session = await launchExtension({ locale })
    try {
      await session.page.goto(`chrome-extension://${session.extensionId}/index.html`)
      await expect(session.page.locator('html')).toHaveAttribute('lang', lang)
      await expect(session.page.locator('.onboarding-card').getByRole('button', { name: restoreLabel, exact: true })).toBeVisible()
    } finally { await session.close() }
  })
}

test('a saved language is kept whatever the browser language', async () => {
  const session = await launchExtension({ locale: 'en-US' })
  try {
    await seedSettings(session, { language: 'zh-CN' })
    await session.page.goto(`chrome-extension://${session.extensionId}/index.html`)
    await expect(session.page.locator('.clock')).toBeVisible()
    await expect(session.page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  } finally { await session.close() }
})

test.describe('Chinese browser', () => {
  test.use({ locale: 'zh-CN' })
  test('searching settings for "language" finds the language setting', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await page.locator('.mnt-settings-entry').first().click()
    const search = page.locator('#workbench-pane input[type=search]')
    for (const term of ['language', '语言']) {
      await search.fill(term)
      await expect(page.getByRole('combobox', { name: '语言', exact: true })).toBeVisible()
    }
  })
})
