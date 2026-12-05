// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaults } from '../core/model'
import { migrateV1 } from '../core/migrate/v1'
import type { ProfileV2 } from '../core/schema/profile'
import { translate } from '../i18n'
import { useSafeMode } from '../app/safeMode'
import { ProfileWidgets } from './ProfileWidgets'
import type { WidgetUpdate } from './ProductivityWidgets'

const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)

async function profile(): Promise<ProfileV2> {
  const migrated = await migrateV1({ ...defaults, language: 'en' }, { id: () => 'main', now: () => '2026-01-01T00:00:00.000Z', add: vi.fn() })
  migrated.widgets = migrated.widgets.filter(widget => widget.type === 'search' || widget.type === 'bookmarks')
  for (const widget of migrated.widgets) if (widget.type === 'search') widget.props.findBookmarks = true
  const group = migrated.bookmarks.groups[0]!
  group.items = [{ ...group.items[0]!, id: 'github', name: 'GitHub', url: 'https://github.com', builtinName: undefined, builtinIcon: undefined, builtinGroup: undefined }]
  return migrated
}

function props(profile: ProfileV2): ComponentProps<typeof ProfileWidgets> {
  return {
    profile, language: 'en', shortcuts: profile.bookmarks.groups.flatMap(group => group.items), onboarding: false,
    onOnboardingAction: vi.fn(), t, onError: vi.fn(), onContextMenu: vi.fn(), onGroups: vi.fn(), onGroupContextMenu: vi.fn(),
    onEdit: vi.fn(), onAdd: vi.fn(), onBookmarkContextMenu: vi.fn(), onCloseMenu: vi.fn(), onOpenSettings: vi.fn(),
    onWidgetChange: vi.fn() as WidgetUpdate,
  }
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, media: '', addEventListener: vi.fn(), removeEventListener: vi.fn() })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('bookmark find-as-you-type', () => {
  it('says when nothing matches and clears the text and the filter together', async () => {
    render(<ProfileWidgets {...props(await profile())} />)
    const input = screen.getByRole('textbox', { name: 'Search' })
    fireEvent.change(input, { target: { value: 'zzz' } })
    expect(screen.queryByRole('link', { name: 'GitHub' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('No websites match “zzz”')
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'GitHub' })).toBeVisible()
  })

  it('clears the same way on Escape', async () => {
    render(<ProfileWidgets {...props(await profile())} />)
    const input = screen.getByRole('textbox', { name: 'Search' })
    fireEvent.change(input, { target: { value: 'zzz' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

})

describe('search box', () => {
  it('drops focus on Escape when empty, without counting towards safe mode', async () => {
    const safe = renderHook(() => useSafeMode())
    render(<ProfileWidgets {...props(await profile())} />)
    const input = screen.getByRole('textbox', { name: 'Search' })
    for (let press = 0; press < 3; press++) {
      input.focus()
      act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
      expect(input).not.toHaveFocus()
    }
    expect(safe.result.current.safe).toBe(false)
    safe.unmount()
  })

  it('shows a clear button while there is text, which empties and refocuses the box', async () => {
    render(<ProfileWidgets {...props(await profile())} />)
    const input = screen.getByRole('textbox', { name: 'Search' })
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument()
    expect(document.querySelector('.search kbd')).toHaveTextContent('/')
    fireEvent.change(input, { target: { value: 'git' } })
    expect(document.querySelector('.search kbd')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
  })

  it('hides the / hint when keyboard shortcuts are off', async () => {
    const value = await profile()
    value.prefs.keyboardShortcuts = false
    render(<ProfileWidgets {...props(value)} />)
    expect(document.querySelector('.search kbd')).not.toBeInTheDocument()
  })
})

describe('widget context menus', () => {
  it('opens the search menu on the search box and the clock menu on the date', async () => {
    const value = await profile()
    value.widgets.push({ id: 'date', type: 'date', area: value.widgets[0]!.area, props: {} } as ProfileV2['widgets'][number])
    const all = props(value)
    render(<ProfileWidgets {...all} />)
    fireEvent.contextMenu(screen.getByRole('textbox', { name: 'Search' }))
    expect(all.onContextMenu).toHaveBeenLastCalledWith(expect.anything(), 'search')
    fireEvent.contextMenu(document.querySelector('.mnt-date')!)
    expect(all.onContextMenu).toHaveBeenLastCalledWith(expect.anything(), 'clock')
  })
})
