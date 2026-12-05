import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { migrateV1 } from '../../core/migrate/v1'
import { defaults, type Settings } from '../../core/model'
import { profileIssues, type ProfileV2 } from '../../core/schema/profile'
import { translate, type Language } from '../../i18n'
import type { ProfileStore } from '../../store/profile'
import { SettingsDrawer, initialTab, matches } from './SettingsDrawer'
import { parsePosition } from './rows'
import { STARTER_SITES } from '../../core/starter-sites'
import { createProductivityWidget } from '../../core/widgets/defaults'

vi.mock('./BackupSection', () => ({ BackupSection: () => <p>backup-stub</p> }))
vi.mock('./ProfileSection', () => ({ ProfileSection: () => <p>profiles-stub</p> }))

let base: ProfileV2
beforeAll(async () => {
  base = await migrateV1(defaults, { id: () => 'p', now: () => '2026-01-01T00:00:00.000Z', add: () => Promise.reject(new Error('none')) })
  // jsdom lacks these, and Radix Select calls them when its trigger is focused.
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
})
afterEach(cleanup)

function setup(options: { profile?: ProfileV2; settings?: Partial<Settings>; language?: Language; initialSection?: string; themeMode?: 'dark' | 'light'; safeMode?: boolean; undoCount?: number } = {}) {
  const language = options.language ?? 'en'
  const profile = options.profile ?? base
  const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate(language, key, params)
  const props = {
    store: createStore<ProfileStore>(() => ({}) as ProfileStore),
    settings: { ...defaults, language, theme: options.themeMode ?? 'dark', ...options.settings },
    profile, t, initialSection: options.initialSection, safeMode: options.safeMode, undoCount: options.undoCount,
    onPatch: vi.fn(), onProfileChange: vi.fn(), onClose: vi.fn(), onWallpaperFile: vi.fn(), onWallpaperFiles: vi.fn(), onWallpaperVideoFile: vi.fn(), onWallpaperRemove: vi.fn(), onReset: vi.fn(), onError: vi.fn(), onUndo: vi.fn(), onQuickBackup: vi.fn(), onToggleSafeMode: vi.fn(),
  }
  const view = render(<><button>opener</button><SettingsDrawer {...props} /></>)
  return {
    ...props,
    rerender: (profile: ProfileV2) => view.rerender(<><button>opener</button><SettingsDrawer {...props} profile={profile} /></>),
    rerenderWith: (changes: Partial<ComponentProps<typeof SettingsDrawer>>) => view.rerender(<><button>opener</button><SettingsDrawer {...props} {...changes} /></>),
  }
}
const lastUpdate = (props: ReturnType<typeof setup>) => {
  const call = props.onProfileChange.mock.calls.at(-1)!
  return { next: (call[0] as (p: ProfileV2) => ProfileV2)(structuredClone(props.profile)), kind: call[1] as string | undefined }
}

/** Saves are queued: every update must compose with the ones before it, like the store applies them. */
const applyAll = (props: ReturnType<typeof setup>) => props.onProfileChange.mock.calls.reduce((profile, [update]) => (update as (p: ProfileV2) => ProfileV2)(profile), structuredClone(props.profile))

describe('SettingsDrawer queued changes', () => {
  it('rotates the date order once per click before the profile comes back', () => {
    const props = setup({ initialSection: 'widgets' })
    const date = props.profile.widgets.find(widget => widget.type === 'date')!
    expect(date).toBeDefined()
    const button = screen.getByRole('button', { name: 'Show weekday → Show month → Show day → Show year' })
    fireEvent.click(button)
    fireEvent.click(button)
    const next = applyAll(props).widgets.find(widget => widget.id === date.id)!
    expect(next.props).toMatchObject({ order: ['day', 'year', 'weekday', 'month'] })
  })

  it('adds one todo per click before the profile comes back', () => {
    const profile = structuredClone(base)
    profile.widgets = [...profile.widgets, createProductivityWidget('todo', profile.widgets[0].area, 'todo-1')]
    const props = setup({ profile, initialSection: 'widgets' })
    fireEvent.click(screen.getByRole('button', { name: 'Add todo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add todo' }))
    const todo = applyAll(props).widgets.find(widget => widget.id === 'todo-1')!
    expect(todo.type === 'todo' && todo.props.items).toHaveLength(2)
  })

  it('never removes a gradient below two stops from a stale copy', () => {
    const gradient = structuredClone(base)
    gradient.background = { ...gradient.background, type: 'gradient', gradient: { angle: 90, stops: ['#000000', '#888888', '#ffffff'] } }
    const props = setup({ profile: gradient, initialSection: 'background' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove stop 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove stop 2' }))
    expect(applyAll(props).background.gradient?.stops).toEqual(['#888888', '#ffffff'])
  })
})

describe('SettingsDrawer memoised rows', () => {
  it('shows the focal preview once the wallpaper URL arrives, with the same t and profile', () => {
    const withImage = structuredClone(base)
    withImage.background = { ...withImage.background, type: 'image', image: { asset: `mnt-asset:${'a'.repeat(64)}`, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const props = setup({ profile: withImage, initialSection: 'background' })
    expect(document.querySelector('.sd-focal-preview')).toBeNull()
    props.rerenderWith({ wallpaperUrl: 'blob:wallpaper' })
    expect(document.querySelector('.sd-focal-preview')).not.toBeNull()
  })

  it('calls the latest callbacks from rows built before they changed', () => {
    const props = setup({ initialSection: 'about' })
    const later = vi.fn()
    props.rerenderWith({ onProfileChange: later })
    fireEvent.change(screen.getByRole('textbox', { name: 'Tab title' }), { target: { value: 'Studio' } })
    fireEvent.blur(screen.getByRole('textbox', { name: 'Tab title' }))
    expect(props.onProfileChange).not.toHaveBeenCalled()
    expect(later).toHaveBeenCalled()
  })
})

describe('SettingsDrawer tabs', () => {
  it('sets and clears the tab title in About', () => {
    const props = setup({ initialSection: 'about' })
    // Text fields save when typing pauses or the field loses focus.
    fireEvent.change(screen.getByRole('textbox', { name: 'Tab title' }), { target: { value: 'Studio' } })
    fireEvent.blur(screen.getByRole('textbox', { name: 'Tab title' }))
    expect(lastUpdate(props).next.prefs.pageTitle).toBe('Studio')
    props.rerender({ ...base, prefs: { ...base.prefs, pageTitle: 'Studio' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Tab title' }), { target: { value: '' } })
    fireEvent.blur(screen.getByRole('textbox', { name: 'Tab title' }))
    expect('pageTitle' in lastUpdate(props).next.prefs).toBe(false)
  })

  it('edits theme variables in Canvas & Widgets', () => {
    const profile: ProfileV2 = { ...base, custom: { ...base.custom, variables: [{ name: '--glow', label: { en: 'Glow', 'zh-CN': '光' }, type: 'toggle', default: 0 }], values: { '--glow': 0 } } }
    const props = setup({ profile, initialSection: 'appearance' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Glow' }))
    expect(lastUpdate(props).next.custom.values['--glow']).toBe(1)
    fireEvent.click(screen.getByRole('tab', { name: 'AI Studio' }))
    expect(screen.queryByRole('checkbox', { name: 'Glow' })).toBeNull()
  })

  it('renders the 3 frequency-tiered tabs with AI Studio active first', () => {
    setup()
    const names = within(screen.getByRole('tablist')).getAllByRole('tab').map(tab => tab.textContent)
    expect(names).toEqual(['AI Studio', 'Canvas & Widgets', 'Backup & Safety'])
    expect(screen.getByRole('tab', { name: 'AI Studio' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('AI Studio')
  })

  it('keeps a roving tabindex on the 3-tab bar', () => {
    setup()
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.filter(tab => tab.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(screen.getByRole('tab', { name: 'AI Studio' })).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('tab', { name: 'Canvas & Widgets' })).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tab', { name: 'Backup & Safety' })).toHaveAttribute('tabindex', '-1')
  })

  it('maps legacy section anchors to the 3 tabs and keeps language in Backup & Safety', () => {
    expect(initialTab('wallpaper-settings')).toBe('canvas')
    expect(initialTab('component-settings')).toBe('canvas')
    expect(initialTab('search-settings')).toBe('canvas')
    expect(initialTab('appearance')).toBe('canvas')
    expect(initialTab('background')).toBe('canvas')
    expect(initialTab('layout')).toBe('canvas')
    expect(initialTab('widgets')).toBe('canvas')
    expect(initialTab('shortcuts')).toBe('canvas')
    expect(initialTab('search')).toBe('canvas')
    expect(initialTab('ai')).toBe('ai')
    expect(initialTab('style')).toBe('ai')
    expect(initialTab('data')).toBe('backup')
    expect(initialTab('data-settings')).toBe('backup')
    expect(initialTab('about')).toBe('backup')
    expect(initialTab('nonsense')).toBe('ai')
    setup({ initialSection: 'component-settings' })
    expect(screen.getByRole('tab', { name: 'Canvas & Widgets' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'Backup & Safety' }))
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeInTheDocument()
  })

  it('pluralizes the website count and points people to the page for edits', () => {
    setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Canvas & Widgets' }))
    expect(screen.getByText('Right-click a website, a group title or the page to add, reorder or remove websites. This section controls how they look.')).toBeInTheDocument()
    expect(screen.getByText('1 website')).toBeInTheDocument()
    expect(screen.queryByText('1 websites')).toBeNull()

    cleanup()
    setup({ settings: { shortcuts: [structuredClone(defaults.shortcuts[0]), { ...structuredClone(defaults.shortcuts[0]), id: 'second', name: 'Second' }] } })
    fireEvent.click(screen.getByRole('tab', { name: 'Canvas & Widgets' }))
    expect(screen.getByText('2 websites')).toBeInTheDocument()
  })

  it('offers no Edit websites button: the page itself is the editor', () => {
    setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Canvas & Widgets' }))
    expect(screen.queryByRole('button', { name: 'Edit websites' })).toBeNull()

    cleanup()
    setup({ language: 'zh-CN' })
    fireEvent.click(screen.getByRole('tab', { name: '画布与组件' }))
    expect(screen.queryByRole('button', { name: '编辑网站' })).toBeNull()
  })

  it('shows profile and backup sections only in Backup & Safety', async () => {
    setup()
    expect(screen.queryByText('profiles-stub')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Backup & Safety' }))
    expect(screen.getByText('profiles-stub')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('backup-stub')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Reset to factory defaults' })).toBeInTheDocument()
  })

  it('removes only unchanged starter sites as one undoable change', () => {
    const profile = structuredClone(base)
    profile.bookmarks.groups[0].items = [structuredClone(STARTER_SITES[0]), { ...STARTER_SITES[1], name: 'My Gmail' }]
    const props = setup({ profile })
    fireEvent.click(screen.getByRole('tab', { name: 'Backup & Safety' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove starter sites' }))
    const { next, kind } = lastUpdate(props)
    expect(kind).toBe('import')
    expect(next.bookmarks.groups[0].items).toEqual([{ ...STARTER_SITES[1], name: 'My Gmail' }])
  })

  it('previews Infinity import counts, adds into Quick links as one undoable change', async () => {
    const props = setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Backup & Safety' }))
    const backup = JSON.stringify({ version: 'v2', data: { site: { sites: [[{ type: 'web', name: 'Imported', target: 'https://imported.example', bgType: 'image' }]] } } })
    const file = new File([backup], 'backup.infinity', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => backup })
    await waitFor(() => expect(screen.getByLabelText('Choose Infinity backup')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Choose Infinity backup'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByText(/Groups: 1.*Links: 1/)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Add to my websites' }))
    const { next, kind } = lastUpdate(props)
    expect(kind).toBe('import')
    expect(next.bookmarks.groups.filter(group => group.builtinName === 'quick-links')).toHaveLength(1)
    expect(next.bookmarks.groups.find(group => group.builtinName === 'quick-links')?.items.map(item => item.name)).toContain('Imported')
    expect(screen.getByRole('status')).toHaveTextContent('Infinity backup imported')
  })

  it('replaces bookmarks from an Infinity import with one undoable change', async () => {
    const props = setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Backup & Safety' }))
    const backup = JSON.stringify({ version: 'v2', data: { site: { sites: [[{ type: 'web', name: 'Imported', target: 'https://imported.example', bgType: 'image' }]] } } })
    const file = new File([backup], 'backup.infinity', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => backup })
    await waitFor(() => expect(screen.getByLabelText('Choose Infinity backup')).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Choose Infinity backup'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Replace my websites' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Replace my websites' }))
    const { next, kind } = lastUpdate(props)
    expect(kind).toBe('import')
    expect(next.bookmarks.groups.flatMap(group => group.items).map(item => item.name)).toEqual(['Imported'])
  })

  it('exposes Undo with badge, Quick Export, Safe Mode pill, and Collapse in the global header', () => {
    const props = setup({ undoCount: 3, safeMode: true })
    const undoBtn = screen.getByRole('button', { name: 'Undo last change, 3' })
    expect(undoBtn).toBeEnabled()
    expect(undoBtn).toHaveTextContent('3')
    fireEvent.click(undoBtn)
    expect(props.onUndo).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: 'Export backup' }))
    expect(props.onQuickBackup).toHaveBeenCalledOnce()

    const safeBtn = screen.getByRole('button', { name: 'Safe Mode' })
    expect(safeBtn).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(safeBtn)
    expect(props.onToggleSafeMode).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(props.onClose).toHaveBeenCalledOnce()
  })
})

describe('SettingsDrawer search', () => {
  it('offers all shared search presets plus Custom, does not offer Baidu, and hides custom template until Custom is chosen', () => {
    setup({ initialSection: 'search' })
    expect(screen.queryByRole('textbox', { name: /Custom URL/ })).toBeNull()
    fireEvent.click(screen.getByRole('combobox', { name: 'Search engine' }))
    const options = screen.getAllByRole('option').map(option => option.textContent)
    expect(options).toEqual(['Google', 'Bing', 'DuckDuckGo', 'Brave Search', 'Startpage', 'Ecosia', 'Qwant', 'Yahoo', 'Yandex', 'Kagi', 'Perplexity', 'Custom'])
    fireEvent.click(screen.getByRole('option', { name: /^Custom$/ }))
    expect(screen.getByRole('textbox', { name: /Custom URL/ })).toBeInTheDocument()
  })

  it('reverts an edited custom URL on Escape without saving it or closing the drawer', () => {
    const template = 'https://www.baidu.com/s?wd={query}'
    const props = setup({ initialSection: 'search', settings: { searchTemplate: template } })
    const field = screen.getByRole('textbox', { name: /Custom URL/ })
    field.focus()
    fireEvent.change(field, { target: { value: 'https://example.com/?q={query}' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(field).toHaveValue(template)
    expect(field).not.toHaveFocus()
    expect(props.onPatch).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('keeps a saved Baidu template as a Custom setting', () => {
    setup({ initialSection: 'search', settings: { searchTemplate: 'https://www.baidu.com/s?wd={query}' } })
    expect(screen.getByRole('textbox', { name: /Custom URL/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('combobox', { name: 'Search engine' }))
    expect(screen.getByRole('option', { name: /^Custom$/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^Baidu$/ })).toBeNull()
  })
  it('matches localized labels across sections and groups the results', () => {
    setup({ language: 'zh-CN' })
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), { target: { value: '圆角' } })
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByRole('heading', { name: '画布与组件' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: '圆角的数值' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: '图标形状' })).toBeInTheDocument()
    expect(screen.queryByText('主题预设')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('2 项设置')
  })

  it('finds option names and the section name', () => {
    setup()
    const box = screen.getByRole('searchbox', { name: 'Search settings' })
    fireEvent.change(box, { target: { value: 'serif' } })
    expect(screen.getByRole('group', { name: 'Display font' })).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'background' } })
    expect(screen.getByRole('heading', { name: 'Canvas & Widgets' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Background type' })).toBeInTheDocument()
  })

  it('shows a usable empty state', () => {
    setup()
    const box = screen.getByRole('searchbox', { name: 'Search settings' })
    fireEvent.change(box, { target: { value: 'qqqq' } })
    expect(screen.getByText('No settings match “qqqq”')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!)
    expect(screen.getByRole('tablist')).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toHaveFocus()
  })

  it('matches every term case-insensitively', () => {
    expect(matches('Corner radius Appearance', 'RADIUS appear')).toBe(true)
    expect(matches('Corner radius Appearance', 'radius blur')).toBe(false)
  })
})

describe('SettingsDrawer focus and keys', () => {
  it('focuses the selected tab, closes on Escape and returns focus to the opener', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const props = setup()
    expect(screen.getByRole('tab', { name: 'AI Studio' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'AI Studio' }), { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
    cleanup()
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('clears the search before closing on Escape', () => {
    const props = setup()
    const box = screen.getByRole('searchbox', { name: 'Search settings' })
    fireEvent.change(box, { target: { value: 'blur' } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(props.onClose).not.toHaveBeenCalled()
    expect(box).toHaveValue('')
  })

  it('ignores keys from outside the drawer so the shortcut editor keeps its own focus', () => {
    const props = setup()
    const outside = screen.getByRole('button', { name: 'opener' })
    fireEvent.keyDown(outside, { key: 'Escape' })
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('wraps Tab inside the drawer on mobile', () => {
    setup()
    const drawer = screen.getByRole('dialog', { name: 'Settings' })
    // jsdom has no layout, so every element counts as rendered.
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
    const focusable = Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), details > summary:first-of-type, [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.closest('details:not([open])') || (el.tagName === 'SUMMARY' && el.parentElement?.tagName === 'DETAILS'))
    const first = focusable[0], last = focusable[focusable.length - 1]
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()
    Reflect.deleteProperty(HTMLElement.prototype, 'offsetParent')
  })
})

describe('SettingsDrawer appearance', () => {
  it('commits a typed number clamped to the range and keeps the slider in step', () => {
    const props = setup({ initialSection: 'appearance' })
    const radius = screen.getByRole('spinbutton', { name: 'Corner radius value' })
    fireEvent.change(radius, { target: { value: '99' } })
    fireEvent.keyDown(radius, { key: 'Enter' })
    expect(lastUpdate(props).next.theme.radius).toBe(28)
    expect(screen.getByRole('slider', { name: 'Corner radius' })).toHaveValue('28')
  })

  it('reverts invalid input and Escape without committing', () => {
    const props = setup({ initialSection: 'appearance' })
    const radius = screen.getByRole('spinbutton', { name: 'Corner radius value' })
    fireEvent.change(radius, { target: { value: '' } })
    fireEvent.blur(radius)
    expect(props.onProfileChange).not.toHaveBeenCalled()
    expect(radius).toHaveValue(14)
  })

  it('reverts an edited hex value on Escape without saving it or closing the drawer', () => {
    const props = setup({ initialSection: 'appearance' })
    const hex = screen.getByRole('textbox', { name: 'Accent color hex value' })
    const saved = (hex as HTMLInputElement).value
    fireEvent.change(hex, { target: { value: '#12' } })
    fireEvent.keyDown(hex, { key: 'Escape' })
    expect(hex).toHaveValue(saved)
    expect(props.onClose).not.toHaveBeenCalled()
    fireEvent.blur(hex)
    expect(props.onProfileChange).not.toHaveBeenCalled()
    fireEvent.keyDown(hex, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('applies a preset as one preset change', () => {
    const props = setup({ initialSection: 'appearance' })
    fireEvent.click(screen.getByRole('button', { name: 'Paper' }))
    const { next, kind } = lastUpdate(props)
    expect(kind).toBe('preset')
    expect(next.theme.preset).toBe('paper')
    expect(next.theme.mode).toBe('light')
    expect(next.bookmarks).toEqual(base.bookmarks)
  })

  it('edits the colors of the resolved mode only, and leaves the preset', () => {
    const light = structuredClone(base)
    light.theme.mode = 'light'
    light.theme.preset = 'paper'
    light.theme.colorLight = { bg: '#f1ede6', surface: '#faf8f4', text: '#2f2b27', accent: '#b04f26' }
    const props = setup({ profile: light, themeMode: 'light', initialSection: 'appearance' })
    fireEvent.change(screen.getByLabelText('Accent color'), { target: { value: '#112233' } })
    const { next } = lastUpdate(props)
    expect(next.theme.colorLight?.accent).toBe('#112233')
    expect(next.theme.color).toEqual(light.theme.color)
    expect(next.theme.preset).toBeUndefined()
  }, 15_000)

  it('warns about low contrast and fixes it with one click', () => {
    const poor = structuredClone(base)
    poor.theme.color = { ...poor.theme.color, text: '#2a4650' }
    const props = setup({ profile: poor, initialSection: 'appearance' })
    expect(screen.getAllByText(/is \d+\.\d:1; at least 4\.5:1/).length).toBeGreaterThan(0)
    const fix = screen.getByRole('button', { name: 'Fix contrast' })
    fireEvent.click(fix)
    const { next } = lastUpdate(props)
    expect(next.theme.color.bg).toBe(poor.theme.color.bg)
    expect(next.theme.color.text).not.toBe('#2a4650')
  })

  it('shows no warning for the default palette', () => {
    setup({ initialSection: 'appearance' })
    expect(screen.queryByRole('button', { name: 'Fix contrast' })).toBeNull()
    expect(screen.getByText('Contrast passes for the Dark palette')).toBeInTheDocument()
  })
})

describe('SettingsDrawer background', () => {
  it('creates the data a new background type needs and hides overlay dim unless image/video', () => {
    const props = setup({ initialSection: 'background' })
    expect(screen.queryByRole('slider', { name: 'Overlay opacity' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Gradient' }))
    const { next } = lastUpdate(props)
    expect(next.background.type).toBe('gradient')
    expect(next.background.gradient?.stops).toHaveLength(2)
  })

  it('selects local video backgrounds and configures wallpaper rotation', () => {
    const asset = `mnt-asset:${'a'.repeat(64)}`
    const withRotation = structuredClone(base)
    withRotation.background = { ...withRotation.background, type: 'image', image: { asset, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' }, rotation: { images: [asset, `mnt-asset:${'b'.repeat(64)}`], interval: 'open' } }
    const props = setup({ profile: withRotation, initialSection: 'background' })
    fireEvent.click(screen.getByRole('radio', { name: 'Every hour' }))
    expect(lastUpdate(props).next.background.rotation?.interval).toBe('hour')
    // Each background type offers only its own upload.
    const images = screen.getByRole('button', { name: 'Upload images (PNG, JPEG, WebP, up to 5 MB each)' }).closest('.sd-file')!.querySelector('input[type=file]') as HTMLInputElement
    expect(images.multiple).toBe(true)
    expect(screen.queryByRole('button', { name: 'Upload a video (MP4 or WebM, up to 30 MB)' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Video' }))
    expect(lastUpdate(props).next.background.type).toBe('video')
    props.rerender({ ...withRotation, background: lastUpdate(props).next.background })
    const video = screen.getByRole('button', { name: 'Upload a video (MP4 or WebM, up to 30 MB)' }).closest('.sd-file')!.querySelector('input[type=file]') as HTMLInputElement
    expect(video.accept).toBe('video/mp4,video/webm')
    expect(screen.queryByRole('button', { name: 'Upload images (PNG, JPEG, WebP, up to 5 MB each)' })).not.toBeInTheDocument()
  }, 15_000)

  it('edits gradient stops between two and three', () => {
    const gradient = structuredClone(base)
    gradient.background = { ...gradient.background, type: 'gradient', gradient: { angle: 90, stops: ['#000000', '#ffffff'] } }
    const props = setup({ profile: gradient, initialSection: 'background' })
    fireEvent.click(screen.getByRole('button', { name: 'Add stop' }))
    expect(lastUpdate(props).next.background.gradient?.stops).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /Remove stop/ })).toBeNull()
  })

  it('adjusts wallpaper fields only when an image exists', () => {
    // The hint lives with the upload pickers, so ask for the image type without an image.
    const noImage = structuredClone(base)
    noImage.background = { ...noImage.background, type: 'image' }
    setup({ profile: noImage, initialSection: 'background' })
    expect(screen.queryByRole('slider', { name: 'Blur' })).toBeNull()
    expect(screen.getByText(/Upload an image to adjust/)).toBeInTheDocument()
    cleanup()
    const withImage = structuredClone(base)
    withImage.background = { ...withImage.background, type: 'image', image: { asset: `mnt-asset:${'a'.repeat(64)}`, blur: 4, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const props = setup({ profile: withImage, initialSection: 'background' })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Blur value' }), { target: { value: '12' } })
    fireEvent.blur(screen.getByRole('spinbutton', { name: 'Blur value' }))
    expect(lastUpdate(props).next.background.image?.blur).toBe(12)
    fireEvent.click(screen.getByRole('radio', { name: 'Top left' }))
    expect(lastUpdate(props).next.background.image?.position).toBe('top-left')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Horizontal position value' }), { target: { value: '30' } })
    fireEvent.blur(screen.getByRole('spinbutton', { name: 'Horizontal position value' }))
    expect(lastUpdate(props).next.background.image?.position).toBe('30% 50%')
  }, 15_000)

  it('parses named and exact focal positions', () => {
    expect(parsePosition('top-left')).toEqual({ named: 'top-left', x: 0, y: 0 })
    expect(parsePosition('left top')).toEqual({ named: 'top-left', x: 0, y: 0 })
    expect(parsePosition('center')).toEqual({ named: 'center', x: 50, y: 50 })
    expect(parsePosition('20% 80%')).toEqual({ x: 20, y: 80 })
    expect(parsePosition('garbage')).toEqual({ x: 50, y: 50 })
  })
})

describe('SettingsDrawer grid drafts', () => {
  it('preserves raw multiline input and applies edits to the latest profile', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const props = setup({ initialSection: 'layout' })
      const input = screen.getByRole('textbox', { name: 'Area grid' })
      fireEvent.change(input, { target: { value: 'overview\nbookmarks\n' } })
      expect(input).toHaveValue('overview\nbookmarks\n')
      const newer = structuredClone(base)
      newer.layout.areaStyles = { overview: { bleed: true } }
      const update = props.onProfileChange.mock.calls.at(-1)![0] as (p: ProfileV2) => ProfileV2
      expect(update(newer).layout.areaStyles?.overview.bleed).toBe(true)
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })
  it('shows invalid track feedback on its own field', () => {
    setup({ initialSection: 'layout' })
    const columns = screen.getAllByRole('textbox', { name: 'Column sizes' })[0]
    fireEvent.change(columns, { target: { value: 'bad-track' } })
    expect(screen.getByRole('alert')).toHaveTextContent('valid grid track size')
  })

  it('clears drafts after a profile or grid replacement', () => {
    const props = setup({ initialSection: 'layout' })
    const input = screen.getByRole('textbox', { name: 'Area grid' })
    fireEvent.change(input, { target: { value: 'invalid invalid\ninvalid .' } })
    const replacement = structuredClone(base)
    replacement.meta.id = 'other'
    replacement.layout.areas = ['bookmarks', 'overview']
    props.rerender(replacement)
    expect(input).toHaveValue('bookmarks\noverview')
  })

  it('moves widgets to a shared breakpoint area and removes obsolete styles atomically', () => {
    const profile = structuredClone(base)
    profile.layout.breakpoints = { narrow: { areas: ['bookmarks', 'overview'] }, medium: { areas: ['bookmarks', 'overview'] } }
    profile.layout.areaStyles = { overview: { bleed: true } }
    const props = setup({ profile, initialSection: 'layout' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Area grid' }), { target: { value: 'bookmarks' } })
    const next = lastUpdate(props).next
    expect(next.widgets.every(widget => widget.area === 'bookmarks')).toBe(true)
    expect(next.layout.areaStyles?.overview).toBeUndefined()
    expect(profileIssues(next)).toEqual([])
  })

  it('does not commit an edit that leaves no shared widget area', () => {
    const profile = structuredClone(base)
    profile.layout.breakpoints = { narrow: { areas: ['overview', 'bookmarks'] } }
    const props = setup({ profile, initialSection: 'layout' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Area grid' }), { target: { value: 'newarea' } })
    expect(props.onProfileChange).not.toHaveBeenCalled()
    // The draft area is offered where widgets are placed: in each widget's card inside Canvas & Widgets.
    fireEvent.click(screen.getAllByRole('combobox', { name: 'Widget area' })[0])
    expect(screen.getByRole('option', { name: 'newarea' })).toBeInTheDocument()
  })

  it('does not commit a candidate with an unrelated validation error', () => {
    const profile = structuredClone(base)
    profile.search.defaultEngineId = 'missing'
    const props = setup({ profile, initialSection: 'layout' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Area grid' }), { target: { value: 'overview\nbookmarks\n' } })
    expect(props.onProfileChange).not.toHaveBeenCalled()
  })
})

describe('SettingsDrawer bookmark settings', () => {
  it('changes a bookmark widget style and source without changing other widgets', () => {
    const profile = structuredClone(base)
    const bookmarks = profile.widgets.find(widget => widget.type === 'bookmarks')!
    const props = setup({ profile, initialSection: 'shortcuts' })
    fireEvent.click(screen.getByRole('combobox', { name: 'Website style' }))
    fireEvent.click(screen.getByRole('option', { name: 'Icons only' }))
    const styled = lastUpdate(props).next
    expect(styled.widgets.find(widget => widget.id === bookmarks.id)?.props.style).toBe('icon-only')
    expect(styled.widgets.filter(widget => widget.type !== 'bookmarks')).toEqual(profile.widgets.filter(widget => widget.type !== 'bookmarks'))
    fireEvent.click(screen.getByRole('combobox', { name: 'Groups shown' }))
    fireEvent.click(screen.getByRole('option', { name: 'Quick links' }))
    expect(lastUpdate(props).next.widgets.find(widget => widget.id === bookmarks.id)?.props.source).toBe(profile.bookmarks.groups[0].id)
  })
})

describe('SettingsDrawer restore and factory reset', () => {
  it('resets a modified row to its default value without touching other fields', async () => {
    const custom = structuredClone(base)
    custom.theme = { ...custom.theme, radius: 3, preset: 'paper' }
    custom.bookmarks.groups[0].name = 'Mine'
    const props = setup({ profile: custom, initialSection: 'appearance' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset Corner radius to its default' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Reset Corner radius to its default' }))
    const { next } = lastUpdate({ ...props, profile: custom } as ReturnType<typeof setup>)
    expect(next.theme.radius).toBe(14)
    expect(next.bookmarks.groups[0].name).toBe('Mine')
  }, 15_000)

  it('uses an inline two-step guard before factory reset without native confirm', () => {
    const props = setup({ initialSection: 'backup' })
    const native = vi.spyOn(window, 'confirm')
    fireEvent.click(screen.getByRole('button', { name: 'Reset to factory defaults' }))
    expect(screen.getByText(/Reset custom styles and restore defaults/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onReset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reset to factory defaults' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }))
    expect(props.onReset).toHaveBeenCalledTimes(1)
    expect(native).not.toHaveBeenCalled()
    native.mockRestore()
  })

  it('hides English-only clock and date formatting options in zh-CN', () => {
    setup({ language: 'zh-CN', initialSection: 'widgets' })
    expect(screen.queryByRole('checkbox', { name: '用英文单词拼写时间' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: '使用序数词' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: '日期用英文序数词' })).toBeNull()
  })
})

describe('SettingsDrawer widget placement', () => {
  const card = (id: string) => within(document.querySelector<HTMLElement>(`[data-widget-card="${id}"]`)!)
  const en = (key: Parameters<typeof translate>[1]) => translate('en', key)

  it('places each widget from its own card, with order buttons disabled at the ends', () => {
    setup({ initialSection: 'widgets' })
    const overview = base.widgets.filter(widget => widget.area === base.widgets.find(item => item.type === 'clock')!.area).sort((a, b) => a.order - b.order)
    const first = overview[0], last = overview.at(-1)!
    const id = (widget: ProfileV2['widgets'][number]) => widget.type === 'clock' ? 'widget-clock' : widget.type === 'date' ? 'widget-date' : widget.type === 'search' ? 'showSearch' : `widget-${widget.type}`
    expect(card(id(first)).getByRole('button', { name: en('settings.widgetMoveUp') })).toBeDisabled()
    expect(card(id(last)).getByRole('button', { name: en('settings.widgetMoveDown') })).toBeDisabled()
  })

  it('moves a widget to the end of another area', () => {
    const props = setup({ initialSection: 'widgets' })
    fireEvent.click(card('widget-clock').getByRole('combobox', { name: 'Widget area' }))
    fireEvent.click(screen.getByRole('option', { name: 'Websites' }))
    const next = lastUpdate(props).next
    const clock = next.widgets.find(widget => widget.type === 'clock')!
    const others = next.widgets.filter(widget => widget.area === 'bookmarks' && widget.id !== clock.id)
    expect(clock.area).toBe('bookmarks')
    expect(clock.order).toBe(Math.max(-1, ...others.map(widget => widget.order)) + 1)
  })

  it('finds placement rows under Canvas & Widgets when searching widget area', () => {
    setup()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'widget area' } })
    expect(screen.getByRole('heading', { name: 'Canvas & Widgets' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'AI Studio' })).toBeNull()
  })
})

describe('SettingsDrawer area style disclosures', () => {
  const block = (area: string) => document.querySelector<HTMLDetailsElement>(`[data-area-style="${area}"]`)!
  const styled = () => {
    const profile = structuredClone(base)
    profile.layout.areaStyles = { overview: { blur: 4 } }
    return profile
  }

  it('starts open only for areas with custom styles, and labels each area', () => {
    setup({ profile: styled(), initialSection: 'layout' })
    expect(block('overview').open).toBe(true)
    expect(block('bookmarks').open).toBe(false)
    expect(block('overview').querySelector('summary')).toHaveTextContent('Overview · Area style')
    expect(block('overview').querySelector('[data-user-content]')).toBeNull()
  })

  it('stays open when its last custom style is reset, and starts over for another profile', () => {
    const props = setup({ profile: styled(), initialSection: 'layout' })
    const reset = structuredClone(props.profile)
    reset.layout.areaStyles = undefined
    props.rerender(reset)
    expect(block('overview').open).toBe(true)
    const other = structuredClone(reset)
    other.meta.id = 'another'
    props.rerender(other)
    expect(block('overview').open).toBe(false)
  })

  it('opens while a search matches and folds again when it is cleared', () => {
    setup({ initialSection: 'layout' })
    const box = screen.getByRole('searchbox', { name: 'Search settings' })
    fireEvent.change(box, { target: { value: 'area blur' } })
    expect(block('overview').open).toBe(true)
    fireEvent.change(box, { target: { value: '' } })
    expect(block('overview').open).toBe(false)
  })
})

describe('SettingsDrawer polish', () => {
  it('keeps .sd on #workbench-pane when collapsed and moves focus out before aria-hidden', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const props = setup()
    const pane = document.getElementById('workbench-pane')!
    expect(pane).toHaveClass('drawer', 'sd')
    expect(pane.contains(document.activeElement)).toBe(true)
    props.rerenderWith({ collapsed: true })
    expect(pane).toHaveClass('drawer', 'sd', 'is-collapsed')
    expect(pane).toHaveAttribute('aria-hidden', 'true')
    expect(pane.contains(document.activeElement)).toBe(false)
    expect(opener).toHaveFocus()
    cleanup()
    opener.remove()
  })

  it('gives Background its own top-level card in Canvas & Widgets', () => {
    setup({ initialSection: 'canvas' })
    const bgCard = screen.getByRole('region', { name: 'Background & wallpaper' })
    expect(within(bgCard).getByRole('radiogroup', { name: 'Background type' })).toBeInTheDocument()
  })

  it('adds and deletes shortcuts directly inside Canvas & Widgets', () => {
    const props = setup({ initialSection: 'canvas' })
    const list = document.querySelector('.wb-shortcuts-list')!
    expect(within(list as HTMLElement).getByText('示例网站')).toBeInTheDocument()
    fireEvent.click(within(list as HTMLElement).getByRole('button', { name: 'Delete 示例网站' }))
    expect(props.onPatch).toHaveBeenLastCalledWith({ shortcuts: [] })

    const form = document.getElementById('form-add-shortcut')!
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Docs' } })
    fireEvent.change(within(form).getByLabelText('URL'), { target: { value: 'example.org' } })
    fireEvent.submit(form)
    const call = props.onPatch.mock.calls.at(-1)![0] as Partial<Settings>
    expect(call.shortcuts).toHaveLength(2)
    expect(call.shortcuts?.[1]).toMatchObject({ name: 'Docs', url: 'https://example.org/' })
  }, 15_000)

  it('assigns data-anchor attributes and scrolls to the mapped card when initialSection opens', async () => {
    const scrollSpy = vi.fn()
    const orig = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollSpy
    try {
      setup({ initialSection: 'component-settings' })
      const widgetsCard = document.querySelector('[data-anchor="widgets"]')
      expect(widgetsCard).not.toBeNull()
      await waitFor(() => expect(scrollSpy).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' })))
    } finally {
      Element.prototype.scrollIntoView = orig
    }
  })

  it('supports resizing workbench width via keyboard and double-click reset on the separator handle', () => {
    const onWorkbenchWidthChange = vi.fn()
    const language = 'en' as const
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate(language, key, params)
    render(<SettingsDrawer
      store={createStore<ProfileStore>(() => ({}) as ProfileStore)}
      settings={{ ...defaults, language, theme: 'dark' }}
      profile={base}
      t={t}
      workbenchWidth={430}
      onWorkbenchWidthChange={onWorkbenchWidthChange}
      onPatch={vi.fn()} onProfileChange={vi.fn()} onClose={vi.fn()} onWallpaperFile={vi.fn()} onWallpaperFiles={vi.fn()} onWallpaperVideoFile={vi.fn()} onWallpaperRemove={vi.fn()} onReset={vi.fn()} onError={vi.fn()}
    />)
    const sep = screen.getByRole('separator', { name: 'Resize workbench width' })
    fireEvent.keyDown(sep, { key: 'ArrowLeft' })
    expect(onWorkbenchWidthChange).toHaveBeenCalledWith(446)
    fireEvent.doubleClick(sep)
    expect(onWorkbenchWidthChange).toHaveBeenCalledWith(430)
  })
})
