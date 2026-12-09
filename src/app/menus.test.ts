import { createElement } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SiteId } from '../core/gesture/types'
import type { Shortcut } from '../core/model'
import { translate } from '../i18n'
import { gestureStore } from '../widgets/gesture/store'
import { AppMenu, menuItems, type MenuActions, type MenuState } from './menus'

const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)
const site = (id: string, name = id): Shortcut => ({ id, name, url: `https://example.com/${id}`, color: '#000000', icon: '' })
const groups = [
  { id: 'a', name: 'First', collapsed: false, items: [site('z', 'Zebra'), site('p', 'apple')] },
  { id: 'b', name: 'Second', collapsed: false, items: [site('one')] },
  { id: 'c', name: 'Empty', collapsed: true, items: [] },
]

function setup(selection: string[] = []) {
  const onGroups = vi.fn()
  const actions: MenuActions = {
    groups, language: 'en', shortcutName: item => item.name, onGroups,
    openSettings: vi.fn(), theme: 'dark', toggleTheme: vi.fn(), addWebsite: vi.fn(), addGroup: vi.fn(), editWebsite: vi.fn(), placeWebsite: vi.fn(),
    selection: new Set(selection), toggleSelect: vi.fn(), removeWebsites: vi.fn(),
    renameGroup: vi.fn(), deleteGroup: vi.fn(), openAll: vi.fn(),
  }
  const at = (state: Omit<MenuState, 'x' | 'y'>) => menuItems({ x: 0, y: 0, ...state }, actions, t)
  /** What `onGroups` would turn the groups into. */
  const applied = () => (onGroups.mock.lastCall![0] as (current: typeof groups) => typeof groups)(groups)
  return { actions, at, applied }
}
const summary = (items: ReturnType<typeof menuItems>) => items.map(item => [item.label, item.disabled ? 'disabled' : item.danger ? 'danger' : ''].filter(Boolean).join(' '))

describe('menuItems', () => {
  it('offers a website open, edit, move, select and remove, and nothing that enters edit mode', () => {
    const { actions, at } = setup()
    const anchor = document.createElement('a')
    const items = at({ target: 'shortcut', shortcut: site('one'), focusTarget: anchor })
    expect(summary(items)).toEqual(['Open in new tab', 'Edit website', 'Move to…', 'Select', 'Remove danger'])
    expect(items[4].separator).toBe(true)
    items[2].onSelect()
    expect(actions.placeWebsite).toHaveBeenCalledWith(site('one'), anchor)
    items[3].onSelect()
    expect(actions.toggleSelect).toHaveBeenCalledWith(site('one'))
    items[4].onSelect()
    expect(actions.removeWebsites).toHaveBeenCalledWith(['one'])
  })

  it('on a selected website, deselects, and moves or removes the whole selection', () => {
    const { actions, at } = setup(['z', 'one', 'p'])
    const items = at({ target: 'shortcut', shortcut: site('one') })
    expect(summary(items)).toEqual(['Open in new tab', 'Edit website', 'Move 3 websites to…', 'Deselect', 'Remove 3 websites danger'])
    items[4].onSelect()
    expect(actions.removeWebsites).toHaveBeenCalledWith(['z', 'one', 'p'])
    expect(summary(setup(['one']).at({ target: 'shortcut', shortcut: site('one') }))).toEqual(['Open in new tab', 'Edit website', 'Move to…', 'Deselect', 'Remove danger'])
  })

  it('on a website outside the selection, acts on that website alone', () => {
    const { actions, at } = setup(['z', 'p'])
    const items = at({ target: 'shortcut', shortcut: site('one') })
    expect(summary(items)).toEqual(['Open in new tab', 'Edit website', 'Move to…', 'Select', 'Remove danger'])
    items[4].onSelect()
    expect(actions.removeWebsites).toHaveBeenCalledWith(['one'])
  })

  it('offers a group every header action, disabling the ones that would do nothing', () => {
    const { at } = setup()
    expect(summary(at({ target: 'group', group: groups[0] }))).toEqual(['Rename', 'Move up disabled', 'Move down', 'Sort A–Z', 'Collapse', 'Open all', 'Add group', 'Delete group danger'])
    expect(summary(at({ target: 'group', group: groups[1] }))).toEqual(['Rename', 'Move up', 'Move down', 'Sort A–Z disabled', 'Collapse', 'Open all', 'Add group', 'Delete group danger'])
    expect(summary(at({ target: 'group', group: groups[2] }))).toEqual(['Rename', 'Move up', 'Move down disabled', 'Sort A–Z disabled', 'Expand', 'Open all disabled', 'Add group', 'Delete group danger'])
  })

  it('in folder display, leaves out collapse and moves a folder past the page grid', () => {
    const { at, applied } = setup()
    expect(summary(at({ target: 'group', group: groups[0], folders: true }))).toEqual(['Rename', 'Move up disabled', 'Move down', 'Sort A–Z', 'Open all', 'Add group', 'Delete group danger'])
    const second = at({ target: 'group', group: groups[1], folders: true })
    expect(summary(second)).toEqual(['Rename', 'Move up', 'Move down', 'Sort A–Z disabled', 'Open all', 'Add group', 'Delete group danger'])
    expect(summary(at({ target: 'group', group: groups[2], folders: true }))).toEqual(['Rename', 'Move up', 'Move down disabled', 'Sort A–Z disabled', 'Open all disabled', 'Add group', 'Delete group danger'])
    second[1].onSelect()
    expect(applied().map(group => group.id)).toEqual(['b', 'a', 'c'])
  })

  it('edits the groups through onGroups, so each change can be undone', () => {
    const { at, applied } = setup()
    const [, , down, sort, collapse] = at({ target: 'group', group: groups[0] })
    down.onSelect()
    expect(applied().map(group => group.id)).toEqual(['b', 'a', 'c'])
    sort.onSelect()
    expect(applied()[0].items.map(item => item.id)).toEqual(['p', 'z'])
    collapse.onSelect()
    expect(applied()[0].collapsed).toBe(true)
  })

  it('offers the page background adding websites, groups and widgets, then desktop settings', () => {
    const { actions, at } = setup()
    const items = at({ target: 'background' })
    expect(summary(items)).toEqual(['Add website', 'Add group', 'Add widget', 'Switch to light mode', 'Desktop and wallpaper settings'])
    items[1].onSelect()
    expect(actions.addGroup).toHaveBeenCalled()
    items[2].onSelect()
    expect(actions.openSettings).toHaveBeenCalledWith('widgets')
  })

  it('offers Show group titles in the background menu when group titles are hidden', () => {
    const { actions } = setup()
    const showGroupTitles = vi.fn()
    const items = menuItems({ x: 0, y: 0, target: 'background' }, { ...actions, showGroupTitles }, t)
    expect(summary(items)).toEqual(['Add website', 'Add group', 'Add widget', 'Show group titles', 'Switch to light mode', 'Desktop and wallpaper settings'])
    items[3].onSelect()
    expect(showGroupTitles).toHaveBeenCalledTimes(1)
  })

  it('keeps the clock and search menus to their settings', () => {
    const { at } = setup()
    expect(summary(at({ target: 'clock' }))).toEqual(['Time and date settings'])
    expect(summary(at({ target: 'search' }))).toEqual(['Search settings'])
  })
})

describe('AppMenu', () => {
  afterEach(() => {
    cleanup()
    act(() => gestureStore.setState({ edit: { gesture: { phase: 'idle' }, selection: new Set() } }))
  })

  it('subscribes to gesture selection reactively while open', () => {
    const { actions } = setup()
    render(createElement(AppMenu, {
      state: { x: 0, y: 0, target: 'shortcut', shortcut: site('one') },
      actions,
      t,
      onClose: vi.fn(),
    }))
    expect(screen.getByRole('menuitem', { name: 'Select' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Move to…' })).toBeTruthy()
    act(() => gestureStore.setState({ edit: { gesture: { phase: 'idle' }, selection: new Set(['one', 'z'] as SiteId[]) } }))
    expect(screen.getByRole('menuitem', { name: 'Deselect' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Move 2 websites to…' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Remove 2 websites' })).toBeTruthy()
  })
})
