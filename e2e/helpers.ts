import { expect, type Page } from '@playwright/test'
import { siYoutube, siReddit, siGmail, siGithub, siGoogledrive, siGooglecalendar } from 'simple-icons'

/** Seeds a pre-existing v1 user before the app bootstraps, preserving upgrade-path defaults. */
const templateShortcuts = [
  ['youtube', 'YouTube', 'https://youtube.com', siYoutube], ['reddit', 'Reddit', 'https://reddit.com', siReddit],
  ['gmail', 'Gmail', 'https://mail.google.com', siGmail], ['github', 'GitHub', 'https://github.com', siGithub],
  ['drive', 'Google Drive', 'https://drive.google.com', siGoogledrive], ['film', 'Film', 'https://example.com/film', null],
  ['code', 'Code', 'https://example.com/code', null], ['calendar', 'Calendar', 'https://calendar.google.com', siGooglecalendar],
] as const
export const templateBookmarks = templateShortcuts.map(([id, name, url, brand]) => ({
  id, name, url, color: `#${brand?.hex ?? '3a5a80'}`, icon: name[0], iconMode: brand ? 'brand' : 'lucide', iconName: id === 'film' ? 'video' : id,
  ...(brand ? { iconColorMode: 'accent', brand: { slug: brand.slug, title: brand.title, path: brand.path, hex: brand.hex } } : {}),
}))

export async function seedTemplateUser(page: Page, language: 'zh-CN' | 'en' = 'zh-CN', wallpaper = false) {
  await seedExistingUser(page, {
    language, theme: 'light', accent: '#3a5a80', shortcuts: templateBookmarks, columns: 3,
    ...(wallpaper ? { wallpaper: '__template-wallpaper__', overlay: 40 } : {}),
  })
}

export async function seedExistingUser(page: Page, settings: Record<string, unknown> = {}) {
  const legacy: Record<string, unknown> = {
    schemaVersion: 1, language: 'zh-CN', theme: 'dark', accent: '#90d5cd', background: '#102932',
    showClock: true, showDate: true, showSearch: true, hour12: false,
    searchTemplate: 'https://www.google.com/search?q={query}',
    shortcuts: [{ id: 'example', name: '示例网站', url: 'https://example.com', color: '#90d5cd', icon: '例' }],
    columns: 6, iconSize: 72, iconShape: 'circle', alignment: 'center', layout: 'stacked', reverse: false, overlay: 35,
    ...settings,
  }
  await page.addInitScript(value => {
    if (value.wallpaper === '__template-wallpaper__') {
      const canvas = document.createElement('canvas')
      canvas.width = 480; canvas.height = 300
      const context = canvas.getContext('2d')!
      const gradient = context.createLinearGradient(0, 0, 480, 300)
      gradient.addColorStop(0, '#c7d5dc'); gradient.addColorStop(.48, '#627782'); gradient.addColorStop(1, '#182530')
      context.fillStyle = gradient; context.fillRect(0, 0, 480, 300)
      for (let i = 0; i < 18; i++) {
        const x = (i * 83) % 480, y = (i * 47) % 240
        const cloud = context.createRadialGradient(x, y, 2, x, y, 100 + (i % 3) * 30)
        cloud.addColorStop(0, `rgba(245,248,250,${.12 + (i % 4) * .025})`); cloud.addColorStop(1, 'rgba(245,248,250,0)')
        context.fillStyle = cloud; context.fillRect(x - 140, y - 140, 280, 280)
      }
      let noise = 1234567
      for (let i = 0; i < 16000; i++) {
        noise = (noise * 1664525 + 1013904223) >>> 0
        const x = noise % 480
        noise = (noise * 1664525 + 1013904223) >>> 0
        const y = noise % 300
        context.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.025)'
        context.fillRect(x, y, 1, 1)
      }
      value.wallpaper = canvas.toDataURL('image/png')
    }
    localStorage.setItem('settings', JSON.stringify(value))
  }, legacy)
}

const TAB_GROUP = {
  ai: 'ai',
  style: 'ai',
  canvas: 'canvas',
  appearance: 'canvas',
  background: 'canvas',
  layout: 'canvas',
  fonts: 'canvas',
  widgets: 'canvas',
  shortcuts: 'canvas',
  search: 'canvas',
  backup: 'backup',
  data: 'backup',
  about: 'backup',
} as const

const TAB_LABELS = {
  ai: ['AI 改版', 'AI Studio'],
  canvas: ['画布与组件', 'Canvas & Widgets'],
  backup: ['备份与安全', 'Backup & Safety'],
} as const

export async function openTab(page: Page, tab: keyof typeof TAB_GROUP) {
  const language = await page.locator('html').getAttribute('lang')
  const group = TAB_GROUP[tab]
  const name = TAB_LABELS[group][language === 'en' ? 1 : 0]
  await page.getByRole('tab', { name, exact: true }).click()
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
  if (tab === 'ai') {
    await expect(page.locator('#ai-step1')).toBeVisible()
    return
  }
  if (tab === 'style') {
    const disclosure = page.locator('[data-anchor="style"] details.wb-disclosure')
    if (await disclosure.getAttribute('open') === null) await disclosure.locator('> summary').click()
    await expect(disclosure).toHaveAttribute('open', '')
    await expect(page.locator('.sd-css .cm-content')).toBeVisible()
    return
  }
  if (tab === 'appearance') {
    const disclosure = page.locator('[data-anchor="appearance"] details.wb-disclosure')
    if (await disclosure.getAttribute('open') === null) await disclosure.locator('> summary').click()
    await expect(disclosure).toHaveAttribute('open', '')
    return
  }
  if (tab === 'data') {
    await expect(page.locator('.backup-section')).toBeVisible()
    return
  }
  if (tab !== 'canvas' && tab !== 'backup') {
    const anchor = page.locator(`[data-anchor="${tab}"]`)
    await expect(anchor).toBeVisible()
    await anchor.scrollIntoViewIfNeeded()
  }
}

export async function setAccent(page: Page, value: string) {
  await openTab(page, 'appearance')
  const label = (await page.locator('html').getAttribute('lang')) === 'en' ? 'Accent color hex value' : '强调色的色值'
  const field = page.getByLabel(label, { exact: true })
  await field.fill(value)
  await field.press('Enter')
}

/**
 * English product and platform terms intentionally retained in the Chinese UI.
 * Keep this list narrow: adding a word here hides a missing translation from the scan.
 */
const ZH_ENGLISH_WORD_WHITELIST = new Set([
  'aa', 'ai', 'api', 'api.anthropic.com', 'api.openai.com', 'baidu', 'barlow', 'bing', 'chatgpt', 'claude', 'condensed', 'cormorant', 'css', 'ctrl+v', 'data', 'deepseek', 'dock', 'english', 'garamond', 'google', 'http', 'https', 'icloud', 'image', 'infinity', 'jpeg', 'json', 'jsonc', 'key', 'kb',
  'kimi', 'kindle', 'markdown', 'mb', 'md', 'mnt', 'nighttab', 'oklch', 'onedrive', 'otf', 'outfit', 'mp4', 'png', 'prefers-reduced-motion', 'promptab', 'px', 'query', 'rgb', 'rrggbb', 'svg', 'ttf', 'url', 'user', 'webm', 'webp', 'woff2', 'xml',
  // Kimi appears in the AI introduction; Kindle appears in the Chinese AI request placeholder; Aa is the preset preview sample. RRGGBB names the fixed color format in validation guidance.
])

/** Returns visible text nodes, excluding content supplied by the user. */
export async function visibleUiText(page: Page) {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const text: string[] = []
    let node: Node | null
    while ((node = walker.nextNode())) {
      const element = node.parentElement
      if (!element || element.closest('[data-user-content],script,style,noscript')) continue
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden' || element.getClientRects().length === 0) continue
      text.push(node.textContent ?? '')
    }
    return text.join(' ')
  })
}

/** Fails when a visible surface leaks untranslated text for its current locale. */
export async function expectLocalizedSurface(page: Page) {
  const language = await page.locator('html').getAttribute('lang')
  const text = (await visibleUiText(page)).replace(/MINIMAL\s*(?:\/\s*)?NEW\s+TAB|Infinity\s+New\s+Tab/gi, '')
  if (language === 'en') {
    expect(text.match(/[㐀-鿿]/g)).toBeNull()
    return
  }
  const words = text.match(/\b[A-Za-z][A-Za-z0-9]*(?:[+.#/-][A-Za-z0-9]+)*\b/g) ?? []
  const unexpected = [...new Set(words.map(word => word.toLocaleLowerCase()).filter(word => word.length > 1 && !ZH_ENGLISH_WORD_WHITELIST.has(word)))]
  expect(unexpected).toEqual([])
}

/** Opens a widget's settings card on the Widgets tab (leaves it open if it already is) and returns it. */
export async function openWidgetCard(page: Page, id: string) {
  const card = page.locator(`[data-widget-card="${id}"]`)
  const details = card.locator('details.sd-widget-details')
  if (await details.getAttribute('open') === null) await details.locator('> summary').click()
  await expect(details).toHaveAttribute('open', '')
  return card
}

/** Selects a built-in layout template card by its exact localized title. */
export async function chooseTemplate(page: Page, name: string) {
  await page.locator('[data-anchor="layout"] .wf-card').filter({
    has: page.locator('.wf-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }),
  }).click()
}

/** Opens an area's style disclosure on the Areas & grid tab (leaves it open if it already is) and returns it. */
export async function openAreaStyle(page: Page, area: string) {
  const block = page.locator(`[data-area-style="${area}"]`)
  if (await block.getAttribute('open') === null) await block.locator('summary').click()
  await expect(block).toHaveAttribute('open', '')
  // The disclosure fades its rows in; wait until they are rendered before reading their text.
  await expect(block.locator('.sd-row').first()).toBeVisible()
  return block
}
