import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { openTab, seedExistingUser } from './helpers'

const tabs = ['appearance', 'background', 'layout', 'widgets', 'shortcuts', 'search', 'style', 'ai', 'data', 'about'] as const

async function audit(page: Page, surface: string) {
  const results = await new AxeBuilder({ page }).analyze()
  const moderate = results.violations.filter(violation => violation.impact === 'moderate')
  expect(moderate, `${surface}: moderate accessibility violations`).toEqual([])
  const blocking = results.violations.filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
  expect(blocking, `${surface}: serious or critical accessibility violations`).toEqual([])
}

for (const preset of ['夜潮', '纸本'] as const) {
  test(`new tab with ${preset} preset has no serious accessibility violations`, async ({ page }) => {
    await seedExistingUser(page)
    await page.goto('/')
    await page.locator('.settings-button').click()
    await openTab(page, 'appearance')
    await page.getByRole('button', { name: preset, exact: true }).click()
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await expect(page.locator('.clock')).toBeVisible()
    await audit(page, `new tab ${preset}`)
  })
}

test('fresh onboarding card has no serious accessibility violations', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.onboarding-card')).toBeVisible()
  await audit(page, 'onboarding')
})

test('edit mode has no serious accessibility violations', async ({ page }) => {
  await seedExistingUser(page)
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  await page.keyboard.press('e')
  await expect(page.locator('.edit-toolbar')).toBeVisible()
  await audit(page, 'edit mode')
})

test('menus and placing a website have no serious accessibility violations', async ({ page }) => {
  await seedExistingUser(page)
  await page.goto('/')
  await expect(page.locator('.clock')).toBeVisible()
  const website = page.locator('.bookmarks [data-sortable-id] a').first()
  await website.click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await audit(page, 'website menu')
  await page.getByRole('menuitem', { name: '移动到…' }).click()
  await expect(page.locator('.mnt-placing-banner')).toBeVisible()
  await audit(page, 'placing')
  await page.keyboard.press('Escape')
  await expect(page.locator('.mnt-placing-banner')).toHaveCount(0)
  await page.locator('.bookmarks .mnt-group-title').first().click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await audit(page, 'group menu')
  await page.keyboard.press('Escape')
  await page.locator('.app').click({ button: 'right', position: { x: 10, y: 10 } })
  await expect(page.getByRole('menu')).toBeVisible()
  await audit(page, 'background menu')
})

for (const tab of tabs) {
  test(`settings ${tab} has no serious accessibility violations`, async ({ page }) => {
    await seedExistingUser(page)
    await page.goto('/')
    await page.locator('.settings-button').click()
    await openTab(page, tab)
    await audit(page, `settings ${tab}`)
  })
}
