/**
 * Everyday-task yardstick: Promptab vs nightTab, driven like a person would drive them.
 *
 * Every task runs from a fresh browser profile in each app, through the shortest path a user
 * would find in the visible UI (no storage seeding, no hidden APIs). A `User` wrapper performs
 * each step and counts what a human must do: clicks/taps, distinct keyboard entries (a typed
 * string or one key/chord), drags, and OS dialog picks (file chooser, colour picker).
 *
 *   npx vite build --outDir /tmp/bench-dist && node scripts/build-brand-catalog.mjs /tmp/bench-dist
 *   npx vite preview --outDir /tmp/bench-dist --host 127.0.0.1 --port 4182 --strictPort &
 *   npx vite-node scripts/bench-vs-nighttab.ts            # all tasks, both viewports, perf, phone audit
 *   npx vite-node scripts/bench-vs-nighttab.ts -- --only add-5,theme --no-perf
 *
 * Env: BENCH_PROMPTAB_URL (default http://127.0.0.1:4182/), BENCH_NIGHTTAB_URL (hosted app),
 * BENCH_RUNS (cold-load runs, default 5), BENCH_LOCALE (browser locale, default en-US). Writes docs/bench/vs-nighttab.json
 * and shots/. Promptab labels come from its own dictionaries in both languages, so the paths work in either UI language.
 */
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { en } from '../src/i18n/en'
import { lazyEn, lazyZh, type LazyMessageKey } from '../src/i18n/lazy'
import { zhCN, type BaseMessageKey } from '../src/i18n/zh-CN'

type AppId = 'promptab' | 'nighttab'
type ViewportId = 'desktop' | 'phone'
type Counts = { clicks: number, keys: number, drags: number, picks: number }
type TaskResult = {
  task: string, app: AppId, viewport: ViewportId, possible: boolean, ok: boolean,
  actions: number, counts: Counts, ms: number, path: string[], note?: string, error?: string, shot?: string,
}
/** Thrown by a flow when the app has no UI for the task; the reason is the finding. */
class Impossible extends Error {}

const APPS: Record<AppId, string> = {
  promptab: process.env.BENCH_PROMPTAB_URL ?? 'http://127.0.0.1:4182/',
  nighttab: process.env.BENCH_NIGHTTAB_URL ?? 'https://zombiefox.github.io/nightTab/',
}
const VIEWPORTS: Record<ViewportId, { width: number, height: number, mobile: boolean }> = {
  desktop: { width: 1440, height: 900, mobile: false },
  phone: { width: 390, height: 844, mobile: true },
}
const OUT = 'docs/bench'
const SHOTS = join(OUT, 'shots')
const RUNS = Number(process.env.BENCH_RUNS ?? 5)
const TILE: Record<AppId, string> = { promptab: 'a.mnt-link', nighttab: 'a.bookmark-link' }
const SITES = [['GitHub', 'github.com'], ['Hacker News', 'news.ycombinator.com'], ['MDN', 'developer.mozilla.org'], ['Wikipedia', 'wikipedia.org'], ['Figma', 'figma.com']] as const
const ACCENT = '#e0457b'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until(check: () => Promise<boolean>, what: string, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await check().catch(() => false)) return; await sleep(100) }
  throw new Error(`timed out waiting for ${what}`)
}

/** Waits until an element stops moving (drawers closing, layout settling) and returns its box. */
async function stableBox(target: Locator) {
  let last = await target.boundingBox()
  for (let i = 0; i < 20; i++) {
    await sleep(100)
    const next = await target.boundingBox()
    if (last && next && Math.abs(last.x - next.x) < 1 && Math.abs(last.y - next.y) < 1) return next
    last = next
  }
  if (!last) throw new Error('target has no box')
  return last
}

/** Performs each human step and counts it. Setup work runs through the same object with `counting` off. */
class User {
  counts: Counts = { clicks: 0, keys: 0, drags: 0, picks: 0 }
  path: string[] = []
  counting = true
  constructor(readonly page: Page, readonly touch: boolean, readonly files: string) {}
  private note(kind: keyof Counts, step: string) { if (!this.counting) return; this.counts[kind]++; this.path.push(step) }
  async click(target: Locator, step: string) {
    await target.scrollIntoViewIfNeeded()
    if (this.touch) await target.tap(); else await target.click()
    this.note('clicks', `${this.touch ? 'tap' : 'click'} ${step}`)
    await sleep(120)
  }
  /** Clicks a point on screen, for targets under a placement overlay. */
  async clickAt(target: Locator, step: string) {
    const box = (await target.boundingBox())!
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    if (this.touch) await this.page.touchscreen.tap(x, y); else await this.page.mouse.click(x, y)
    this.note('clicks', `${this.touch ? 'tap' : 'click'} ${step}`)
    await sleep(150)
  }
  async rightClickAt(x: number, y: number, step: string) {
    await this.page.mouse.click(x, y, { button: 'right' })
    this.note('clicks', `right-click ${step}`)
    await sleep(150)
  }
  async longPressAt(x: number, y: number, step: string) {
    const cdp = await this.page.context().newCDPSession(this.page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await sleep(800)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    this.note('clicks', `long-press ${step}`)
    await sleep(150)
  }
  /** Right-click on desktop, long-press on touch. */
  async menu(target: Locator, step: string) {
    await target.scrollIntoViewIfNeeded()
    if (this.touch) {
      const box = await stableBox(target)
      await this.longPressAt(box.x + box.width / 2, box.y + box.height / 2, step)
      return
    } else {
      await target.click({ button: 'right' })
      this.note('clicks', `right-click ${step}`)
    }
    await sleep(150)
  }
  async type(text: string, step = `type "${text}"`) { await this.page.keyboard.type(text); this.note('keys', step); await sleep(80) }
  async press(key: string, step = `press ${key}`) { await this.page.keyboard.press(key); this.note('keys', step); await sleep(150) }
  /** Focus a field if it is not focused, select what is in it if anything, then type. */
  async fill(field: Locator, text: string, step: string) {
    if (!await field.evaluate(element => element === document.activeElement)) await this.click(field, step)
    if (await field.inputValue()) {
      // Ctrl+A on desktop, a select-all gesture on touch: one action either way.
      await field.selectText()
      this.note('keys', `select existing text in ${step}`)
    }
    await this.type(text, `type "${text}" in ${step}`)
  }
  /** A native <select>: open it, choose the option. */
  async select(field: Locator, label: string, step: string) {
    await field.selectOption({ label }); this.note('clicks', `open ${step}`); this.note('clicks', `choose "${label}"`); await sleep(150)
  }
  /** A native colour picker: open it, choose the colour. */
  async pickColour(field: Locator, hex: string, step: string) {
    await field.scrollIntoViewIfNeeded()
    await field.evaluate((element, value) => {
      const input = element as HTMLInputElement
      // The native setter, so frameworks that track the previous value still see a change.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }, hex)
    this.note('clicks', `open colour picker ${step}`); this.note('picks', `choose ${hex}`); await sleep(200)
  }
  /** Clicks something that opens the OS file chooser, then picks a file in it. */
  async pickFile(trigger: Locator, file: string, step: string) {
    const chooser = this.page.waitForEvent('filechooser', { timeout: 5000 })
    await this.click(trigger, step)
    await (await chooser).setFiles(file)
    this.note('picks', `pick ${file.split('/').pop()}`)
    await sleep(300)
  }
  async download(trigger: Locator, step: string) {
    const download = this.page.waitForEvent('download', { timeout: 8000 })
    await this.click(trigger, step)
    const file = join(this.files, (await download).suggestedFilename())
    await (await download).saveAs(file)
    return file
  }
  get actions() { return this.counts.clicks + this.counts.keys + this.counts.drags + this.counts.picks }
}

type Ctx = { u: User, page: Page, app: AppId, phone: boolean, wallpaper: string, files: string, newPage: () => Promise<Page> }
type Flow = (c: Ctx) => Promise<void>
type Task = {
  id: string, title: string,
  /** Viewports the task makes sense on (default both). */
  viewports?: ViewportId[],
  /** Uncounted preparation (a second group to move into, etc.) done through the UI. */
  setup?: Partial<Record<AppId, Flow>>,
  run: Record<AppId, Flow>,
}

// ---------- Promptab paths ----------
type MessageKey = BaseMessageKey | LazyMessageKey
/** A Promptab message in both UI languages. */
const both = (key: MessageKey) => key in lazyZh
  ? [lazyZh[key as LazyMessageKey], lazyEn[key as LazyMessageKey]]
  : [zhCN[key as BaseMessageKey], en[key as BaseMessageKey]]
/** Exact-match text pattern for a Promptab message in either language. */
const label = (key: MessageKey) => new RegExp(`^(${both(key).map(text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`)
/** CSS for an element whose `attr` is a Promptab message in either language. */
const byAttr = (scope: string, attr: string, key: MessageKey) => both(key).map(text => `${scope}[${attr}="${text}"]`).join(', ')
const P = {
  menuItem: (page: Page, key: MessageKey) => page.locator('[role=menu] button').filter({ hasText: label(key) }).first(),
  tile: (page: Page, name: string) => page.locator('a.mnt-link').filter({ hasText: name }).first(),
  names: (page: Page) => page.locator('a.mnt-link').evaluateAll(links => links.map(link => link.textContent?.trim() ?? '')),
  async openSettings(c: Ctx) {
    await c.u.click(c.page.locator('.mnt-settings-entry, .settings-button').first(), 'settings handle')
    await c.page.locator('#workbench-pane').waitFor()
  },
  async closeSettings(c: Ctx) {
    await c.u.click(c.page.locator(byAttr('#workbench-pane button', 'aria-label', 'settings.close')), 'close settings')
  },
  /** Right-click (long-press on touch) a point of empty page: left margin beside the website grid. */
  async bgMenu(c: Ctx) {
    const grid = (await c.page.locator('.mnt-group-title').first().boundingBox())!
    const x = c.phone ? 6 : 60, y = grid.y + 60
    if (c.phone) await c.u.longPressAt(x, y, 'empty page area')
    else await c.u.rightClickAt(x, y, 'empty page area')
  },
  async addGroup(c: Ctx, name: string) {
    // On a phone the group heading's visible "⋯" button opens the group menu, which offers "Add group".
    if (c.phone) await c.u.click(c.page.locator('.mnt-group-more').first(), 'group heading "⋯" button')
    else await P.bgMenu(c)
    await c.u.click(P.menuItem(c.page, 'groups.add'), '"Add group"')
    await sleep(250)
    await c.u.type(name)
    await c.u.press('Enter')
    await until(async () => await c.page.locator('.mnt-folder[title="' + name + '"], .mnt-group-title').filter({ hasText: name }).count() > 0
      || await c.page.locator(`.mnt-folder[title="${name}"]`).count() > 0, `group ${name}`)
  },
  async addSite(c: Ctx, url: string, name?: string) {
    await c.u.click(c.page.locator('button.add-shortcut').first(), '"+ Add website" tile')
    const field = c.page.locator('input[inputmode=url]')
    await field.waitFor()
    await sleep(200)
    await c.u.type(url)
    if (name) await c.u.fill(c.page.locator(byAttr('input', 'placeholder', 'editor.namePlaceholder')), name, 'name')
    await c.u.press('Enter')
    await until(async () => !await field.isVisible(), 'editor closes')
  },
}

// ---------- nightTab paths ----------
const N = {
  tile: (page: Page, name: string) => page.locator('a.bookmark-link').filter({ hasText: name }).first(),
  toolbar: (page: Page, label: string) => page.locator(`button.toolbar-item[aria-label="${label}"], button.toolbar-item:has-text("${label}")`).first(),
  async edit(c: Ctx) { await c.u.click(N.toolbar(c.page, 'Edit groups and bookmarks'), 'Edit (pencil) toolbar button') },
  async settings(c: Ctx, section: string) {
    await c.u.click(N.toolbar(c.page, 'Open settings menu'), 'settings (gear)')
    await c.u.click(c.page.locator('.menu-nav button').filter({ hasText: new RegExp(`^${section}$`) }).first(), `"${section}" menu`)
  },
  async closeMenu(c: Ctx) { await c.u.press('Escape', 'Esc closes menu') },
  async addBookmark(c: Ctx, name: string, url: string) {
    await c.u.click(N.toolbar(c.page, 'Add'), 'Add (+) toolbar button')
    await c.u.click(c.page.locator('.dropdown-menu-button').filter({ hasText: 'New Bookmark' }), '"New Bookmark"')
    await c.u.fill(c.page.locator('#display-name-text'), name, 'name')
    await c.u.click(c.page.locator('.tab-nav-button').filter({ hasText: 'Address' }), '"Address" tab')
    await c.u.fill(c.page.locator('#url'), url, 'URL')
    await c.u.click(c.page.locator('.modal-control-button').filter({ hasText: /^Add$/ }), '"Add"')
    await until(async () => await c.page.locator('.modal').count() === 0, 'modal closes')
  },
  async addGroup(c: Ctx, name: string) {
    await c.u.click(N.toolbar(c.page, 'Add'), 'Add (+) toolbar button')
    await c.u.click(c.page.locator('.dropdown-menu-button').filter({ hasText: 'New Group' }), '"New Group"')
    await c.u.fill(c.page.locator('.modal #name-text'), name, 'group name')
    await c.u.click(c.page.locator('.modal-control-button').filter({ hasText: /^Add$/ }), '"Add"')
    await until(async () => await c.page.locator('.modal').count() === 0, 'modal closes')
  },
  groups: (page: Page) => page.locator('.group-name-text, .group-name').evaluateAll(nodes => nodes.map(node => node.textContent?.trim() ?? '').filter(Boolean)),
}

/** No app opens a named site from the search box, so both fall back to Tab until Reddit has focus, then Enter. */
async function tabToReddit(c: Ctx) {
  let guard = 0
  do {
    if (++guard > 60) throw new Error('Tab never reached Reddit')
    await c.u.press('Tab')
  } while (!await c.page.evaluate(() => (document.activeElement as HTMLAnchorElement | null)?.href?.includes('reddit') ?? false))
  const nav = c.page.waitForURL(/reddit\.com/, { timeout: 5000 })
  await c.u.press('Enter')
  await nav
}

const tasks: Task[] = [
  {
    id: 'add-5', title: 'Add 5 websites',
    run: {
      async promptab(c) {
        for (const [, url] of SITES) await P.addSite(c, url)
        // Promptab names a site from its address; record what it chose (nightTab gets the names typed in).
        c.u.path.push(`(names filled in automatically: ${(await P.names(c.page)).slice(-5).join(', ')})`)
        if (await c.page.locator('a.mnt-link').count() < 13) throw new Error('not all 5 sites added')
      },
      async nighttab(c) {
        const before = await c.page.locator('a.bookmark-link').count()
        for (const [name, url] of SITES) await N.addBookmark(c, name, url)
        if (await c.page.locator('a.bookmark-link').count() !== before + 5) throw new Error('not all 5 bookmarks added')
      },
    },
  },
  {
    id: 'edit', title: "Edit one website's name and URL",
    run: {
      async promptab(c) {
        await c.u.menu(P.tile(c.page, 'Reddit'), 'Reddit tile')
        await c.u.click(P.menuItem(c.page, 'shortcuts.edit'), '"Edit website"')
        await c.u.fill(c.page.locator('input[inputmode=url]'), 'https://old.reddit.com', 'URL')
        await c.u.fill(c.page.locator(byAttr('input', 'placeholder', 'editor.namePlaceholder')), 'Old Reddit', 'name')
        await c.u.press('Enter')
        await until(async () => (await P.tile(c.page, 'Old Reddit').getAttribute('href'))?.includes('old.reddit.com') ?? false, 'edited tile')
      },
      async nighttab(c) {
        await N.edit(c)
        await c.u.click(c.page.locator('.bookmark').filter({ hasText: 'Reddit' }).locator('.bookmark-control-edit'), 'tile "Edit" button')
        await c.u.fill(c.page.locator('#display-name-text'), 'Old Reddit', 'name')
        await c.u.click(c.page.locator('.tab-nav-button').filter({ hasText: 'Address' }), '"Address" tab')
        await c.u.fill(c.page.locator('#url'), 'https://old.reddit.com', 'URL')
        await c.u.click(c.page.locator('.modal-control-button').filter({ hasText: /^Save$/ }), '"Save"')
        await N.edit(c)
        await until(async () => (await N.tile(c.page, 'Old Reddit').getAttribute('href'))?.includes('old.reddit.com') ?? false, 'edited tile')
      },
    },
  },
  {
    id: 'move', title: 'Move a website to another group',
    setup: { async promptab(c) { await P.addGroup(c, 'Work') } },
    run: {
      async promptab(c) {
        await c.u.menu(P.tile(c.page, 'Reddit'), 'Reddit tile')
        await c.u.click(P.menuItem(c.page, 'groups.moveTo'), '"Move to…"')
        await c.u.clickAt(c.page.locator('.mnt-folder[title="Work"]'), '"Work" folder as the drop target')
        await until(async () => (await c.page.locator('.mnt-folder[title="Work"]').getAttribute('aria-label'))?.includes('1') ?? false, 'Work holds 1 site')
      },
      async nighttab(c) {
        await N.edit(c)
        await c.u.click(c.page.locator('.bookmark').filter({ hasText: 'Reddit' }).locator('.bookmark-control-edit'), 'tile "Edit" button')
        await c.u.click(c.page.locator('.tab-nav-button').filter({ hasText: 'Position' }), '"Position" tab')
        await c.u.select(c.page.locator('#position-destination-group'), 'Dev sites', 'group dropdown')
        await c.u.click(c.page.locator('.modal-control-button').filter({ hasText: /^Save$/ }), '"Save"')
        await N.edit(c)
        await until(async () => await c.page.locator('.group').filter({ hasText: 'Dev sites' }).locator('a.bookmark-link', { hasText: 'Reddit' }).count() === 1, 'Reddit in Dev sites')
      },
    },
  },
  {
    id: 'group', title: 'Create a group / folder',
    run: {
      async promptab(c) { await P.addGroup(c, 'Work') },
      async nighttab(c) { await N.addGroup(c, 'Work'); await until(async () => (await N.groups(c.page)).includes('Work'), 'group Work') },
    },
  },
  {
    id: 'reorder-groups', title: 'Reorder groups (move the second group first)',
    setup: {
      async promptab(c) {
        await P.addGroup(c, 'Work')
        await c.u.menu(P.tile(c.page, 'Reddit'), 'Reddit tile')
        await c.u.click(P.menuItem(c.page, 'groups.moveTo'), '"Move to…"')
        await c.u.clickAt(c.page.locator('.mnt-folder[title="Work"]'), '"Work" folder')
      },
    },
    run: {
      async promptab(c) {
        // Default folder display: the folder's menu moves it up past the page grid, so its websites show on the page.
        await c.u.menu(c.page.locator('.mnt-folder[title="Work"]'), '"Work" folder')
        await c.u.click(P.menuItem(c.page, 'menu.moveUp'), '"Move up"')
        await until(async () => (await c.page.locator('.mnt-group-title .mnt-group-name').first().textContent())?.includes('Work') ?? false, 'Work first')
      },
      async nighttab(c) {
        await N.edit(c)
        await c.u.click(c.page.locator('.group').filter({ hasText: 'Dev sites' }).locator('.group-control-up').first(), '"Move this group up"')
        await N.edit(c)
        await until(async () => (await N.groups(c.page))[0] === 'Dev sites', 'Dev sites first')
      },
    },
  },
  {
    id: 'accent', title: 'Change accent colour',
    run: {
      async promptab(c) {
        // An accent swatch sits under the settings handle on the page edge.
        await c.u.pickColour(c.page.locator('.wb-edge-accent input[type=color]'), ACCENT, 'edge accent swatch')
        await until(async () => (await c.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent'))).toLowerCase().includes(ACCENT.slice(1)), 'accent applied')
      },
      async nighttab(c) {
        await c.u.pickColour(c.page.locator('#theme-accent-quick'), ACCENT, 'header accent swatch')
        await until(async () => (await c.page.evaluate(() => JSON.parse(localStorage.getItem('nightTab') ?? '{}').state?.theme?.accent?.rgb)).r === 224, 'accent saved')
      },
    },
  },
  {
    id: 'theme', title: 'Switch light / dark',
    run: {
      async promptab(c) {
        const before = await c.page.evaluate(() => document.documentElement.dataset.theme ?? document.documentElement.className)
        if (c.phone) {
          await P.openSettings(c)
          await c.u.click(c.page.getByRole('tab', { name: label('wb.tab.canvas') }), '"Canvas & Widgets" tab')
          await c.u.click(c.page.locator('#workbench-pane button').filter({ hasText: label('settings.themeLight') }).first(), '"Light"')
          await P.closeSettings(c)
        } else await c.u.press('d', 'press D (shown in ? help)')
        await until(async () => await c.page.evaluate(() => document.documentElement.dataset.theme ?? document.documentElement.className) !== before, 'theme changes')
      },
      async nighttab(c) {
        const before = await c.page.evaluate(() => document.documentElement.className)
        if (c.phone) {
          await N.settings(c, 'Theme')
          await c.u.click(c.page.locator('label[for=theme-style-light]'), '"Light" radio')
          await N.closeMenu(c)
        } else await c.u.press('Control+Alt+d', 'press Ctrl+Alt+D (shown in settings)')
        await until(async () => await c.page.evaluate(() => document.documentElement.className) !== before, 'theme changes')
      },
    },
  },
  {
    id: 'wallpaper', title: 'Set a wallpaper from a local image',
    run: {
      async promptab(c) {
        await P.openSettings(c)
        await c.u.click(c.page.getByRole('tab', { name: label('wb.tab.canvas') }), '"Canvas & Widgets" tab')
        await c.u.click(c.page.locator('#workbench-pane button').filter({ hasText: label('settings.bgImage') }).first(), '"Image" background')
        const upload = c.page.locator('#workbench-pane button.sd-file-button').filter({ hasText: label('settings.wallpaperUpload') })
        await c.u.pickFile(upload, c.wallpaper, 'upload image')
        await P.closeSettings(c)
        await until(async () => await c.page.evaluate(() => [...document.querySelectorAll('*')].some(e => getComputedStyle(e).backgroundImage.includes('blob:') || getComputedStyle(e).backgroundImage.includes('data:image'))), 'wallpaper painted')
      },
      async nighttab() {
        throw new Impossible('Background → Image only takes an image URL (theme.background.image.url); there is no file upload, so a local picture has to be hosted somewhere first.')
      },
    },
  },
  {
    id: 'find', title: 'Find a saved website by keyword ("redd")',
    run: {
      async promptab(c) {
        // Finding saved websites while typing is on by default.
        if (c.phone) await c.u.click(c.page.locator('#search'), 'search box'); else await c.u.press('/', 'press / to focus search')
        await c.u.type('redd')
        await until(async () => await c.page.locator('a.mnt-link:visible').count() === 1, 'only Reddit left')
      },
      async nighttab(c) {
        await c.u.click(c.page.locator('#header-search-string'), 'search box')
        await c.u.type('redd')
        await until(async () => await c.page.locator('a.bookmark-link:visible').count() === 1, 'only Reddit left')
      },
    },
  },
  {
    id: 'open-keyboard', title: 'Open "Reddit" with the keyboard only', viewports: ['desktop'],
    run: {
      promptab: tabToReddit,
      nighttab: tabToReddit,
    },
  },
  {
    id: 'delete-undo', title: 'Delete a website, then undo',
    run: {
      async promptab(c) {
        await c.u.menu(P.tile(c.page, 'Reddit'), 'Reddit tile')
        await c.u.click(P.menuItem(c.page, 'menu.remove'), '"Remove"')
        await until(async () => await P.tile(c.page, 'Reddit').count() === 0, 'Reddit removed')
        await c.u.click(c.page.locator('button').filter({ hasText: label('undo.action') }).first(), 'toast "Undo"')
        await until(async () => await P.tile(c.page, 'Reddit').count() === 1, 'Reddit back')
      },
      async nighttab(c) {
        await N.edit(c)
        await c.u.click(c.page.locator('.bookmark').filter({ hasText: 'Reddit' }).locator('.bookmark-control-remove'), 'tile "Remove" button')
        await c.u.click(c.page.locator('.modal-control-button').filter({ hasText: /^Remove$/ }), 'confirm "Remove" ("This can not be undone")')
        await N.edit(c)
        await until(async () => await N.tile(c.page, 'Reddit').count() === 0, 'Reddit removed')
        throw new Impossible('no undo after removing a bookmark (no toast, no shortcut; the bookmark has to be re-added by hand)')
      },
    },
  },
  {
    id: 'backup-restore', title: 'Export a backup and restore it into a fresh profile',
    setup: {
      async promptab(c) { await P.addSite(c, 'github.com') },
      async nighttab(c) { await N.addBookmark(c, 'GitHub', 'github.com') },
    },
    run: {
      async promptab(c) {
        await P.openSettings(c)
        const file = await c.u.download(c.page.locator(byAttr('#workbench-pane button', 'aria-label', 'settings.export')), 'workbench "Export backup"')
        const fresh = await c.newPage()
        c.u.path.push('— fresh profile —')
        const restore = fresh.locator('.onboarding-card button').filter({ hasText: label('onboarding.restore') }).first()
        await restore.waitFor()
        const fu = new User(fresh, c.phone, c.files); fu.counts = c.u.counts; fu.path = c.u.path
        await fu.pickFile(restore, file, 'onboarding "Restore from backup" (opens the file chooser)')
        await fu.click(fresh.locator('.backup-preview button').filter({ hasText: label('backup.restore') }).first(), 'preview card "Restore backup"')
        await until(async () => await fresh.locator('a.mnt-link').filter({ hasText: /GitHub/ }).count() === 1, 'GitHub restored', 8000)
      },
      async nighttab(c) {
        await N.settings(c, 'Data')
        const file = await c.u.download(c.page.locator('button').filter({ hasText: /^Export data$/ }), '"Export data"')
        const fresh = await c.newPage()
        c.u.path.push('— fresh profile —')
        const fu = new User(fresh, c.phone, c.files); fu.counts = c.u.counts; fu.path = c.u.path
        await fu.click(N.toolbar(fresh, 'Open settings menu'), 'settings (gear)')
        await fu.click(fresh.locator('.menu-nav button').filter({ hasText: /^Data$/ }).first(), '"Data" menu')
        await fu.pickFile(fresh.locator('label[for=restore-data], .menu-content .button:has-text("Import")').first(), file, '"Import from file"')
        await fu.click(fresh.locator('.modal-control-button').filter({ hasText: /^Import$/ }), 'import dialog "Import"')
        await until(async () => await fresh.locator('a.bookmark-link').filter({ hasText: /GitHub/ }).count() === 1, 'GitHub restored', 8000)
      },
    },
  },
  {
    id: 'first-run', title: "First run to a personalised page (UI in the browser's language, demo sites gone, 3 own sites, own accent)",
    run: {
      async promptab(c) {
        // The goal is the UI in the browser's language: English for en-US, Chinese for zh-CN. Language names are autonyms.
        const want = (process.env.BENCH_LOCALE ?? 'en-US').startsWith('zh') ? 'zh-CN' : 'en'
        const lang = await c.page.locator('html').getAttribute('lang')
        await P.openSettings(c)
        const search = c.page.locator('#workbench-pane input[type=search]')
        if (lang !== want) {
          await c.u.fill(search, 'language', 'settings search')
          await c.u.click(c.page.locator(byAttr('#workbench-pane button', 'aria-label', 'settings.language')), 'language dropdown')
          await c.u.click(c.page.getByRole('option', { name: want === 'en' ? 'English' : '简体中文' }), 'browser language')
          await until(async () => await c.page.locator('html').getAttribute('lang') === want, 'UI in the browser language')
          c.u.path.push(`(fresh profile opened in ${lang} although the browser wants ${want})`)
        }
        const remove = c.page.locator('#workbench-pane button').filter({ hasText: label('settings.removeStarterSites') }).first()
        if (!await remove.isVisible().catch(() => false)) await c.u.click(c.page.getByRole('tab', { name: label('wb.tab.backup') }), '"Backup & Safety" tab')
        await c.u.click(remove, '"Remove starter websites"')
        await P.closeSettings(c)
        await c.u.pickColour(c.page.locator('.wb-edge-accent input[type=color]'), ACCENT, 'edge accent swatch')
        for (const [, url] of SITES.slice(0, 3)) {
          await c.u.click(c.page.locator('button.add-shortcut').or(c.page.locator('.onboarding-card button').filter({ hasText: label('onboarding.add') })).first(), '"+ Add website" (onboarding "Add first website" on an empty page)')
          await sleep(200); await c.u.type(url); await c.u.press('Enter')
          await sleep(300)
        }
        const dismiss = c.page.locator('button').filter({ hasText: label('onboarding.dismiss') }).first()
        if (await dismiss.isVisible().catch(() => false)) await c.u.click(dismiss, 'onboarding "Not now"')
        await until(async () => await c.page.locator('html').getAttribute('lang') === want, 'UI in the browser language')
        await until(async () => await c.page.locator('a.mnt-link').count() === 3, 'only my 3 sites')
        await until(async () => (await c.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mnt-accent'))).includes(ACCENT.slice(1)), 'my accent')
      },
      async nighttab(c) {
        await N.edit(c)
        for (let i = 0; i < 2; i++) {
          await c.u.click(c.page.locator('.group-control-remove').first(), '"Remove this group"')
          const confirm = c.page.locator('.modal-control-button').filter({ hasText: /^Remove$/ })
          if (await confirm.isVisible().catch(() => false)) await c.u.click(confirm, 'confirm "Remove"')
          await sleep(300)
        }
        await N.edit(c)
        for (const [name, url] of SITES.slice(0, 3)) await N.addBookmark(c, name, url)
        await c.u.pickColour(c.page.locator('#theme-accent-quick'), ACCENT, 'header accent swatch')
        await until(async () => await c.page.locator('a.bookmark-link').count() === 3, 'only my 3 sites')
        await until(async () => (await c.page.evaluate(() => JSON.parse(localStorage.getItem('nightTab') ?? '{}').state?.theme?.accent?.rgb)).r === 224, 'my accent')
      },
    },
  },
]

// ---------- harness ----------
async function freshContext(browser: Browser, viewport: ViewportId): Promise<BrowserContext> {
  const v = VIEWPORTS[viewport]
  return browser.newContext({ viewport: { width: v.width, height: v.height }, isMobile: v.mobile, hasTouch: v.mobile, deviceScaleFactor: 1, locale: process.env.BENCH_LOCALE ?? 'en-US', acceptDownloads: true })
}
async function openApp(context: BrowserContext, app: AppId) {
  const page = await context.newPage()
  await page.goto(APPS[app], { waitUntil: 'load' })
  await page.locator(TILE[app]).first().waitFor({ timeout: 15000 })
  await sleep(400)
  return page
}

async function runTask(browser: Browser, task: Task, app: AppId, viewport: ViewportId, wallpaper: string): Promise<TaskResult> {
  const files = mkdtempSync(join(tmpdir(), 'bench-dl-'))
  const contexts: BrowserContext[] = []
  const newPage = async () => { const ctx = await freshContext(browser, viewport); contexts.push(ctx); return openApp(ctx, app) }
  const page = await newPage()
  const u = new User(page, VIEWPORTS[viewport].mobile, files)
  const c: Ctx = { u, page, app, phone: VIEWPORTS[viewport].mobile, wallpaper, files, newPage }
  const result: TaskResult = { task: task.id, app, viewport, possible: true, ok: false, actions: 0, counts: u.counts, ms: 0, path: u.path }
  try {
    const setup = task.setup?.[app]
    if (setup) { u.counting = false; await setup(c); u.counting = true }
    const start = Date.now()
    try {
      await task.run[app](c)
      result.ok = true
    } finally { result.ms = Date.now() - start }
  } catch (error) {
    if (error instanceof Impossible) { result.possible = false; result.note = error.message }
    else result.error = (error as Error).message.split('\n')[0]
    const shot = `${task.id}-${app}-${viewport}.png`
    await page.screenshot({ path: join(tmpdir(), shot) }).catch(() => undefined)
    result.shot = join(tmpdir(), shot)
  }
  result.counts = u.counts
  result.actions = u.actions
  for (const ctx of contexts) await ctx.close()
  return result
}

type LoadSample = { fcp: number, clickable: number, usable: number }

/** Opens the app in a new tab of `context` and times first paint and the first website tile a click would land on. */
async function timeOpen(context: BrowserContext, app: AppId): Promise<LoadSample> {
  const page = await context.newPage()
  await page.addInitScript(selector => {
    const w = window as unknown as { __clickable?: number }
    const poll = () => {
      const tile = document.querySelector(selector)
      const box = tile?.getBoundingClientRect()
      if (tile && box && box.width > 0) {
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        if (hit && (hit === tile || tile.contains(hit)) && Number(getComputedStyle(tile).opacity) > 0.5) { w.__clickable = performance.now(); return }
      }
      requestAnimationFrame(poll)
    }
    requestAnimationFrame(poll)
  }, TILE[app])
  await page.goto(APPS[app], { waitUntil: 'load' })
  await page.waitForFunction(() => (window as unknown as { __clickable?: number }).__clickable !== undefined
    && performance.getEntriesByName('first-contentful-paint').length > 0, null, { timeout: 15000 })
  const m = await page.evaluate(() => ({
    fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN,
    clickable: (window as unknown as { __clickable: number }).__clickable,
  }))
  await page.close()
  // A tile can be hit-testable before anything is painted (nightTab) or long after a loading screen paints (Promptab).
  return { fcp: Math.round(m.fcp), clickable: Math.round(m.clickable), usable: Math.round(Math.max(m.fcp, m.clickable)) }
}

/**
 * Cold load (fresh profile, empty HTTP cache) and repeat open (second new tab in the same profile), with every request
 * to the app's own origin served from one in-memory copy so neither app pays network. Routing was checked against
 * direct loads and adds no measurable time (Promptab 277–289 ms routed vs 283–299 ms direct, 9 requests each).
 */
async function coldLoad(browser: Browser, app: AppId) {
  const origin = new URL(APPS[app]).origin
  const cache = new Map<string, { status: number, headers: Record<string, string>, body: Buffer }>()
  const runs: { cold: LoadSample, repeat: LoadSample }[] = []
  let jsBytes = 0, jsGzip = 0, requests = 0
  const external = new Set<string>()
  for (let i = 0; i <= RUNS; i++) {
    const context = await freshContext(browser, 'desktop')
    let js = 0, gz = 0, count = 0
    await context.route('**/*', async route => {
      const url = route.request().url()
      if (!url.startsWith(origin)) { if (!url.startsWith('data:') && !url.startsWith('blob:')) external.add(new URL(url).host); return route.continue() }
      count++
      let hit = cache.get(url)
      if (!hit) {
        const response = await route.fetch()
        hit = { status: response.status(), headers: response.headers(), body: await response.body() }
        cache.set(url, hit)
      }
      if (/javascript/.test(hit.headers['content-type'] ?? '') || /\.m?js(\?|$)/.test(url)) { js += hit.body.length; gz += gzipSync(hit.body).length }
      return route.fulfill({ status: hit.status, headers: hit.headers, body: hit.body })
    })
    const cold = await timeOpen(context, app)
    if (i === 1) { jsBytes = js; jsGzip = gz; requests = count }
    const repeat = await timeOpen(context, app)
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
    if (i > 0) runs.push({ cold, repeat }) // run 0 only fills the in-memory copy
  }
  const stat = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return { median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1] } }
  const summary = (pick: (r: { cold: LoadSample, repeat: LoadSample }) => LoadSample) => ({
    fcp: stat(runs.map(r => pick(r).fcp)), clickable: stat(runs.map(r => pick(r).clickable)), usable: stat(runs.map(r => pick(r).usable)),
  })
  return { runs, cold: summary(r => r.cold), repeat: summary(r => r.repeat), coldJsBytes: jsBytes, coldJsGzip: jsGzip, coldRequests: requests, externalHosts: [...external] }
}

async function phoneAudit(browser: Browser, app: AppId) {
  const context = await freshContext(browser, 'phone')
  const page = await openApp(context, app)
  const audit = await page.evaluate(selector => {
    const width = window.innerWidth, height = window.innerHeight
    const hittable = (el: Element) => {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.bottom < 0 || r.top > document.documentElement.scrollHeight) return false
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || Number(style.opacity) === 0 || style.pointerEvents === 'none') return false
      const cx = Math.min(Math.max(r.x + r.width / 2, 0), width - 1), cy = r.y + r.height / 2
      if (cy < 0 || cy > height) return true // below the fold: assume reachable by scrolling
      const hit = document.elementFromPoint(cx, cy)
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el))
    }
    const targets = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button]')].filter(hittable)
    const small = targets.map(el => { const r = el.getBoundingClientRect(); return { el, w: Math.round(r.width), h: Math.round(r.height) } })
      .filter(t => t.w < 44 || t.h < 44)
      .map(t => `${t.el.tagName.toLowerCase()} "${(t.el.getAttribute('aria-label') || t.el.textContent || (t.el as HTMLInputElement).placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 30)}" ${t.w}x${t.h}`)
    const tiles = [...document.querySelectorAll(selector)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= height && r.right <= width + 1 })
    return {
      scrollWidth: document.documentElement.scrollWidth, viewportWidth: width,
      horizontalOverflow: document.documentElement.scrollWidth > width,
      tapTargets: targets.length, under44: small.length, under44Examples: small.slice(0, 8),
      tilesAboveFold: tiles.length, tilesTotal: document.querySelectorAll(selector).length,
    }
  }, TILE[app])
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `phone-${app}.jpg`), type: 'jpeg', quality: 55 })
  await context.close()
  return audit
}

/** The few screenshots the report cites, taken through the same UI paths. */
async function evidenceShots(browser: Browser) {
  mkdirSync(SHOTS, { recursive: true })
  const shot = (page: Page, name: string, clip?: { x: number, y: number, width: number, height: number }) => page.screenshot({ path: join(SHOTS, name), type: 'jpeg', quality: 55, clip })
  const open = async (app: AppId) => {
    const context = await freshContext(browser, 'desktop')
    const page = await openApp(context, app)
    const u = new User(page, false, tmpdir()); u.counting = false
    return { context, page, c: { u, page, app, phone: false, wallpaper: '', files: tmpdir(), newPage: () => Promise.reject(new Error('unused')) } as Ctx }
  }
  let s = await open('promptab')
  await shot(s.page, 'promptab-first-run.jpg', { x: 240, y: 280, width: 960, height: 520 })
  await s.context.close()
  s = await open('promptab')
  await P.addGroup(s.c, 'Work')
  await s.c.u.menu(s.page.locator('.mnt-folder[title="Work"]'), 'Work')
  const menu = (await s.page.locator('[role=menu]').boundingBox())!
  await shot(s.page, 'promptab-group-menu.jpg', { x: menu.x - 140, y: menu.y - 60, width: menu.width + 180, height: menu.height + 70 })
  await s.context.close()
  s = await open('nighttab')
  await N.edit(s.c)
  await s.c.u.click(s.page.locator('.bookmark').filter({ hasText: 'Reddit' }).locator('.bookmark-control-remove'), 'remove')
  const modal = (await s.page.locator('.modal').boundingBox())!
  await shot(s.page, 'nighttab-remove-cannot-undo.jpg', modal)
  await s.context.close()
}

const find = (results: TaskResult[], task: string, app: AppId, viewport: ViewportId) => results.find(r => r.task === task && r.app === app && r.viewport === viewport)

/** One markdown row per task: actions, seconds and outcome for each app on one viewport, with Promptab's earlier count. */
function markdownTable(results: TaskResult[], before: TaskResult[], viewport: ViewportId) {
  const cell = (r?: TaskResult) => !r ? '–' : !r.possible ? (r.actions ? `not possible (wall after ${r.actions} steps)` : 'not possible') : r.ok ? `${r.actions} (${(r.ms / 1000).toFixed(1)} s)` : `failed: ${r.error}`
  const rows = tasks.filter(task => results.some(r => r.task === task.id && r.viewport === viewport)).map(task => {
    const old = find(before, task.id, 'promptab', viewport)
    return `| ${task.title} | ${old?.ok ? old.actions : '–'} | ${cell(find(results, task.id, 'promptab', viewport))} | ${cell(find(results, task.id, 'nighttab', viewport))} |`
  })
  return [`| Task (${viewport}) | Promptab before | Promptab now (time) | nightTab (time) |`, '| --- | --- | --- | --- |', ...rows].join('\n')
}

/** Tasks that miss the bar: Promptab failed, or needs more actions than nightTab, or ties above the 1–2 action floor. */
function verdict(results: TaskResult[]) {
  return results.filter(r => r.app === 'promptab').flatMap(p => {
    const n = find(results, p.task, 'nighttab', p.viewport)
    const where = `${p.viewport} ${p.task}`
    if (!p.ok) return [`${where}: Promptab ${p.possible ? `failed (${p.error})` : 'not possible'}`]
    if (!n?.ok || !n.possible) return []
    if (p.actions > n.actions) return [`${where}: Promptab ${p.actions} > nightTab ${n.actions}`]
    if (p.actions === n.actions && p.actions > 2) return [`${where}: tie at ${p.actions} (above the 1–2 action floor)`]
    return []
  })
}

async function makeWallpaper(browser: Browser, dir: string) {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 } })
  await page.setContent('<body style="margin:0;height:200px;background:linear-gradient(135deg,#ffb27a,#7a5cff 60%,#13203a)"></body>')
  const file = join(dir, 'wallpaper.png')
  await page.screenshot({ path: file })
  await page.close()
  return file
}

async function main() {
  const args = process.argv.slice(2)
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null
  const viewports = (args.includes('--viewport') ? [args[args.indexOf('--viewport') + 1]] : ['desktop', 'phone']) as ViewportId[]
  const browser = await chromium.launch({ channel: 'chromium' })
  const scratch = mkdtempSync(join(tmpdir(), 'bench-'))
  const wallpaper = await makeWallpaper(browser, scratch)
  const results: TaskResult[] = []
  for (const viewport of viewports) for (const task of tasks) {
    if (only && !only.includes(task.id)) continue
    if (task.viewports && !task.viewports.includes(viewport)) continue
    for (const app of ['promptab', 'nighttab'] as AppId[]) {
      const r = await runTask(browser, task, app, viewport, wallpaper)
      results.push(r)
      console.log(`${viewport.padEnd(7)} ${task.id.padEnd(15)} ${app.padEnd(8)} ${r.ok ? 'ok ' : r.possible ? 'ERR' : 'n/a'} actions=${r.actions} ${r.ms}ms ${r.error ?? r.note ?? ''}`)
      if (process.env.BENCH_VERBOSE) console.log('   ', r.path.join(' → '))
    }
  }
  const perf = args.includes('--no-perf') ? undefined : { promptab: await coldLoad(browser, 'promptab'), nighttab: await coldLoad(browser, 'nighttab') }
  const phone = args.includes('--no-perf') ? undefined : { promptab: await phoneAudit(browser, 'promptab'), nighttab: await phoneAudit(browser, 'nighttab') }
  if (!args.includes('--no-shots')) await evidenceShots(browser)
  await browser.close()
  if (perf) for (const app of ['promptab', 'nighttab'] as AppId[]) console.log(app, JSON.stringify({ cold: perf[app].cold, repeat: perf[app].repeat, js: perf[app].coldJsBytes, gzip: perf[app].coldJsGzip, requests: perf[app].coldRequests, external: perf[app].externalHosts }))
  if (phone) console.log(JSON.stringify(phone, null, 1))
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(OUT, 'vs-nighttab.json')
  mkdirSync(OUT, { recursive: true })
  writeFileSync(out, JSON.stringify({
    generatedAt: new Date().toISOString(), apps: APPS, viewports: VIEWPORTS, coldLoadRuns: RUNS,
    counting: 'actions = clicks/taps + distinct keyboard entries (a typed string or one key/chord) + drags + OS dialog picks (file chooser, colour picker)',
    results, perf, phone,
  }, null, 2) + '\n')
  console.log('wrote', out)
  const beforeFile = args.includes('--before') ? args[args.indexOf('--before') + 1] : join(OUT, 'vs-nighttab.before.json')
  const before: TaskResult[] = existsSync(beforeFile) ? JSON.parse(readFileSync(beforeFile, 'utf8')).results : []
  for (const viewport of viewports) console.log('\n' + markdownTable(results, before, viewport))
  const misses = verdict(results)
  console.log(misses.length ? `\nMisses the bar:\n${misses.map(line => `- ${line}`).join('\n')}` : '\nNo task where Promptab needs more actions than nightTab.')
}

await main()
