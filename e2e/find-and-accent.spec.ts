import { expect, test, type Page } from '@playwright/test'

async function freshPage(page: Page) {
  await page.goto('./')
  await expect(page.locator('a.mnt-link').first()).toBeVisible()
}

test('typing in search finds saved websites out of the box, and the keyboard reaches the match', async ({ page }) => {
  await freshPage(page)
  const search = page.locator('#search')
  await page.keyboard.press('/')
  await page.keyboard.type('redd')
  await expect(page.locator('a.mnt-link:visible')).toHaveCount(1)
  await expect(page.locator('a.mnt-link:visible')).toContainText('Reddit')

  await search.press('ArrowDown')
  await expect(page.locator('a.mnt-link').filter({ hasText: 'Reddit' })).toBeFocused()

  await search.focus()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(page.locator('a.mnt-link:visible')).not.toHaveCount(1)
})

test('Enter still searches the web while websites are filtered', async ({ page }) => {
  await page.route('https://www.google.com/**', route => route.fulfill({ body: 'results' }))
  await freshPage(page)
  await page.locator('#search').fill('redd')
  await expect(page.locator('a.mnt-link:visible')).toHaveCount(1)
  await page.locator('#search').press('Enter')
  await expect(page).toHaveURL(/google\.com\/search\?q=redd/)
})

test('turning finding off in settings sends typing only to the web', async ({ page }) => {
  await freshPage(page)
  const before = await page.locator('a.mnt-link:visible').count()
  await page.locator('.settings-button').click()
  const chinese = (await page.evaluate(() => document.documentElement.lang)).startsWith('zh')
  await page.locator('#workbench-pane input[type=search]').fill(chinese ? '筛选' : 'filter')
  await page.locator('#workbench-pane label').filter({ hasText: /Filter websites as you type|输入时筛选网站/ }).first().click()
  await page.keyboard.press('Escape')
  await page.locator('#search').fill('redd')
  await expect(page.locator('a.mnt-link:visible')).toHaveCount(before)
})

test('turning finding off while websites are filtered shows every website again', async ({ page }) => {
  await freshPage(page)
  const before = await page.locator('a.mnt-link:visible').count()
  await page.locator('#search').fill('redd')
  await expect(page.locator('a.mnt-link:visible')).toHaveCount(1)
  await page.locator('.settings-button').click()
  const chinese = (await page.evaluate(() => document.documentElement.lang)).startsWith('zh')
  await page.locator('#workbench-pane input[type=search]').fill(chinese ? '筛选' : 'filter')
  await page.locator('#workbench-pane label').filter({ hasText: /Filter websites as you type|输入时筛选网站/ }).first().click()
  await page.keyboard.press('Escape')
  await expect(page.locator('#search')).toHaveValue('')
  await expect(page.locator('a.mnt-link:visible')).toHaveCount(before)
})

for (const viewport of [{ name: 'desktop', width: 1440, height: 900, touch: false }, { name: 'phone', width: 390, height: 844, touch: true }]) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.touch, isMobile: viewport.touch })
    test('the accent swatch on the page edge changes the accent in one pick', async ({ page }) => {
      await freshPage(page)
      const swatch = page.locator('.wb-edge-accent')
      await expect(swatch).toBeVisible()
      // Nothing on the page covers it: a real click or tap would land on the swatch.
      await swatch.click({ trial: true })
      const box = (await swatch.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1)
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)
      await swatch.locator('input[type=color]').evaluate((input: HTMLInputElement) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '#e0457b')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent').toLowerCase())).toContain('e0457b')
      await page.reload()
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent').toLowerCase())).toContain('e0457b')
    })
  })
}
