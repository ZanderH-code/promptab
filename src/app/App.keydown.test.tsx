import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaults, type Settings } from '../core/model'
import { migrateV1 } from '../core/migrate/v1'
import type { ProfileV2 } from '../core/schema/profile'

// Mutable so one file can cover both the loading page and the loaded page.
const app = vi.hoisted(() => ({ settings: null as Settings | null, profile: null as ProfileV2 | null, undo: vi.fn(), patch: vi.fn(), run: vi.fn() }))
vi.mock('./useSettings', () => ({ useSettings: () => ({ settings: app.settings, profile: app.profile, store: null, error: null, setError: vi.fn(), patch: app.patch, reset: vi.fn(), undo: app.undo, undoNotice: false, run: app.run }) }))
vi.mock('./useWallpaper', () => ({ useWallpaper: () => ({ url: '', videoUrl: '', posterUrl: '' }) }))
// The key handler is the subject; widgets only add unrelated work here.
vi.mock('../widgets/ProfileWidgets', () => ({ ProfileWidgets: () => null }))
const { default: App } = await import('./App')

const profile = await migrateV1(defaults, { id: () => 'main', now: () => '2026-01-01T00:00:00.000Z', add: vi.fn() })
profile.prefs.keyboardShortcuts = true

function renderLoaded() {
  app.settings = defaults
  app.profile = profile
  return render(<App />)
}

function press(init: KeyboardEventInit) {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })) })
}

const safeBanner = () => document.querySelector('.mnt-banner[data-kind="safe"]')

afterEach(() => {
  cleanup()
  app.settings = null
  app.profile = null
  vi.clearAllMocks()
  document.body.innerHTML = ''
  history.replaceState(null, '', '/')
})

describe('App while settings load', () => {
  it.each(['a', ',', 'd', 'e', '/'])('ignores the %s shortcut instead of throwing', key => {
    render(<App />)
    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => { errors.push(event.error); event.preventDefault() }
    window.addEventListener('error', onError)
    press({ key })
    window.removeEventListener('error', onError)
    expect(errors).toEqual([])
  })
})

describe('App undo guard', () => {
  it('still undoes while the settings drawer is open, because the drawer edits the page', () => {
    renderLoaded()
    document.body.insertAdjacentHTML('beforeend', '<div class="drawer sd"></div>')
    press({ key: 'z', ctrlKey: true })
    expect(app.undo).toHaveBeenCalledTimes(1)
  })

  it('undoes with Ctrl/Cmd+Z on the page itself', () => {
    renderLoaded()
    press({ key: 'z', ctrlKey: true })
    expect(app.undo).toHaveBeenCalledTimes(1)
    press({ key: 'z', metaKey: true })
    expect(app.undo).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a modal dialog', '<div class="modal-backdrop"></div>'],
    ['a folder dialog', '<div class="mnt-folder-dialog" role="dialog"></div>'],
  ])('does not undo the page behind %s', (_name, html) => {
    renderLoaded()
    document.body.insertAdjacentHTML('beforeend', html)
    press({ key: 'z', ctrlKey: true })
    expect(app.undo).not.toHaveBeenCalled()
  })
})

describe('App without edit mode', () => {
  it('does nothing when E is pressed', () => {
    renderLoaded()
    press({ key: 'e' })
    press({ key: 'E' })
    expect(document.querySelector('nav[aria-label="Desktop editing tools"]')).toBeNull()
    expect(document.querySelector('.bookmarks[aria-busy]')).toBeNull()
    expect(location.hash).toBe('')
  })

  it('still enters safe mode on three Escape presses', () => {
    renderLoaded()
    press({ key: 'Escape' })
    press({ key: 'Escape' })
    expect(location.hash).toBe('')
    press({ key: 'Escape' })
    expect(safeBanner()).not.toBeNull()
    expect(location.hash).toBe('#safe')
  })
})

describe('App workbench shortcut', () => {
  it('toggles the Quiet Workbench with Ctrl+\\ and Cmd+\\', () => {
    renderLoaded()
    const shell = document.getElementById('app-shell')
    expect(shell).not.toBeNull()
    expect(shell?.classList.contains('is-workbench-open')).toBe(false)

    press({ key: '\\', ctrlKey: true })
    expect(shell?.classList.contains('is-workbench-open')).toBe(true)

    press({ key: '\\', metaKey: true })
    expect(shell?.classList.contains('is-workbench-open')).toBe(false)
  })
})

describe('App page background menu', () => {
  /** jsdom has no PointerEvent, so give a mouse event the touch pointer type the long press looks for. */
  const touch = (type: 'pointerdown' | 'pointermove' | 'pointerup', target: Element, clientX = 120, clientY = 160) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY })
    Object.defineProperty(event, 'pointerType', { value: 'touch' })
    fireEvent(target, event)
  }

  it('opens with Shift+F10 and ContextMenu when focus is on body or main, and returns focus on Escape', async () => {
    app.settings = { ...defaults, language: 'en' }
    app.profile = profile
    render(<App />)
    const main = document.querySelector('main') as HTMLElement
    main.tabIndex = -1
    main.focus()
    expect(document.activeElement).toBe(main)

    act(() => { main.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })) })
    const menu = await screen.findByRole('menu')
    expect(menu).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Add website' })).toHaveFocus()
    expect(screen.getByRole('menuitem', { name: 'Add group' })).toBeVisible()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(main)

    main.blur()
    press({ key: 'ContextMenu' })
    expect(await screen.findByRole('menu')).toBeVisible()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not open the background menu with Shift+F10 when focus is inside an interactive control', async () => {
    renderLoaded()
    const main = document.querySelector('main') as HTMLElement
    const btn = document.createElement('button')
    btn.textContent = 'Test'
    main.appendChild(btn)
    btn.focus()
    act(() => { btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })) })
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens on touch long-press on bare background and ignores follow-up contextmenu and click', async () => {
    vi.useFakeTimers()
    try {
      renderLoaded()
      const main = document.querySelector('main') as HTMLElement
      touch('pointerdown', main, 120, 160)
      await act(async () => { vi.advanceTimersByTime(460) })
      await act(async () => { await Promise.resolve() })
      expect(screen.getByRole('menu')).toBeVisible()

      // Native contextmenu firing after long-press does not close or duplicate the menu.
      fireEvent.contextMenu(main, { clientX: 120, clientY: 160 })
      expect(screen.getAllByRole('menu')).toHaveLength(1)

      // Lifting finger and synthetic click do not immediately close the menu.
      touch('pointerup', main, 120, 160)
      fireEvent.click(main)
      expect(screen.getByRole('menu')).toBeVisible()

      // A later tap outside closes it.
      await act(async () => { vi.advanceTimersByTime(500) })
      fireEvent.click(main)
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels background touch long-press on move, early pointerup, scroll, or excluded targets', async () => {
    vi.useFakeTimers()
    try {
      renderLoaded()
      const main = document.querySelector('main') as HTMLElement

      // Move > 10px cancels.
      touch('pointerdown', main, 100, 100)
      touch('pointermove', main, 115, 100)
      await act(async () => { vi.advanceTimersByTime(500) })
      expect(screen.queryByRole('menu')).toBeNull()

      // Early pointerup cancels.
      touch('pointerdown', main, 100, 100)
      await act(async () => { vi.advanceTimersByTime(200) })
      touch('pointerup', main, 100, 100)
      await act(async () => { vi.advanceTimersByTime(300) })
      expect(screen.queryByRole('menu')).toBeNull()

      // Scroll cancels.
      touch('pointerdown', main, 100, 100)
      fireEvent.scroll(window)
      await act(async () => { vi.advanceTimersByTime(500) })
      expect(screen.queryByRole('menu')).toBeNull()

      // Excluded targets do not open background menu.
      const clock = document.createElement('div')
      clock.setAttribute('data-widget', 'clock')
      main.appendChild(clock)
      touch('pointerdown', clock, 100, 100)
      await act(async () => { vi.advanceTimersByTime(500) })
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers Show group titles in the background menu when any bookmarks widget hides titles', async () => {
    const hiddenTitles = structuredClone(profile)
    for (const widget of hiddenTitles.widgets) if (widget.type === 'bookmarks') widget.props = { ...widget.props, showGroupTitles: false }
    app.settings = { ...defaults, language: 'en' }
    app.profile = hiddenTitles
    render(<App />)

    press({ key: 'F10', shiftKey: true })
    const item = await screen.findByRole('menuitem', { name: 'Show group titles' })
    fireEvent.click(item)
    expect(app.run).toHaveBeenCalledTimes(1)

    const updateProfile = vi.fn((_id: string, fn: (p: ProfileV2) => ProfileV2) => fn(hiddenTitles))
    const callback = app.run.mock.calls[0][0] as (store: { getState: () => { updateProfile: typeof updateProfile } }, id: string) => unknown
    const updated = callback({ getState: () => ({ updateProfile }) }, 'main') as ProfileV2
    expect(updateProfile).toHaveBeenCalledTimes(1)
    for (const widget of updated.widgets) if (widget.type === 'bookmarks') expect(widget.props.showGroupTitles).toBe(true)
  })
})
