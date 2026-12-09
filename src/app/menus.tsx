import type { Shortcut } from '../core/model'
import type { ProfileV2 } from '../core/schema/profile'
import type { Language, Translate } from '../i18n'
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu'
import { useGesture } from '../widgets/gesture/store'
import { reorderGroup, sortItemsByName } from '../widgets/groupOrder'
import '../i18n/lazy'

type Group = ProfileV2['bookmarks']['groups'][number]
export type MenuTarget = 'background' | 'clock' | 'search' | 'shortcut' | 'group'
/** `folders` is true in folder display, where the first group is the page's grid and the rest are folder tiles. */
export type MenuState = { x: number; y: number; target: MenuTarget; shortcut?: Shortcut; group?: Group; folders?: boolean; focusTarget?: HTMLElement }

/** What the menus act through. Every group edit goes through `onGroups`, so undo covers it. */
export type MenuActions = {
  groups: Group[]
  language: Language
  shortcutName: (item: Group['items'][number]) => string
  onGroups: (update: (groups: Group[]) => Group[]) => void
  openSettings: (section: string) => void
  /** The light or dark mode the page shows now; the page menu offers the other one. */
  theme: 'light' | 'dark'
  toggleTheme: () => void
  addWebsite: () => void
  addGroup: () => void
  showGroupTitles?: () => void
  editWebsite: (shortcut: Shortcut) => void
  placeWebsite: (shortcut: Shortcut, near?: HTMLElement) => void
  /** The selected websites: moving or removing one of them acts on them all. */
  selection: ReadonlySet<string>
  toggleSelect: (shortcut: Shortcut) => void
  removeWebsites: (ids: string[]) => void
  renameGroup: (group: Group) => void
  deleteGroup: (group: Group) => void
  openAll: (group: Group) => void
}

function groupItems(group: Group, folders: boolean, actions: MenuActions, t: Translate): ContextMenuItem[] {
  const index = actions.groups.findIndex(candidate => candidate.id === group.id)
  // In folder display, moving a folder above the first group shows its websites on the page and turns that group into a folder.
  const update = (change: (group: Group) => Group) => actions.onGroups(current => current.map(candidate => candidate.id === group.id ? change(candidate) : candidate))
  const items: ContextMenuItem[] = [
    { label: t('groups.rename'), onSelect: () => actions.renameGroup(group) },
    { label: t('menu.moveUp'), disabled: index <= 0, onSelect: () => actions.onGroups(current => reorderGroup(current, group.id, -1)) },
    { label: t('menu.moveDown'), disabled: index >= actions.groups.length - 1, onSelect: () => actions.onGroups(current => reorderGroup(current, group.id, 1)) },
    { label: t('menu.sortAZ'), disabled: group.items.length < 2, onSelect: () => update(current => ({ ...current, items: sortItemsByName(current.items, actions.shortcutName, actions.language) })) },
  ]
  // Collapsing shows nothing on a folder tile or on the grid that holds them.
  if (!folders) items.push({ label: t(group.collapsed ? 'menu.expand' : 'menu.collapse'), onSelect: () => update(current => ({ ...current, collapsed: !current.collapsed })) })
  items.push(
    { label: t('groups.openAll'), disabled: !group.items.length, onSelect: () => actions.openAll(group) },
    { label: t('groups.add'), onSelect: actions.addGroup },
    { label: t('groups.delete'), danger: true, separator: true, onSelect: () => actions.deleteGroup(group) },
  )
  return items
}

/** The items each menu offers. None needs edit mode or a drag: every edit-mode action has one here. */
export function menuItems(state: MenuState, actions: MenuActions, t: Translate): ContextMenuItem[] {
  const { shortcut, group } = state
  if (state.target === 'group' && group) return groupItems(group, !!state.folders, actions, t)
  if (state.target === 'shortcut' && shortcut) {
    const selected = actions.selection.has(shortcut.id), count = selected ? actions.selection.size : 1
    return [
      { label: t('menu.openNewTab'), onSelect: () => { window.open(shortcut.url, '_blank', 'noopener') } },
      { label: t('shortcuts.edit'), onSelect: () => actions.editWebsite(shortcut) },
      { label: count > 1 ? t('menu.moveCount', { count }) : t('groups.moveTo'), onSelect: () => actions.placeWebsite(shortcut, state.focusTarget) },
      // The menu closes on the website it was opened from, so the keyboard carries on selecting from there.
      { label: t(selected ? 'menu.deselect' : 'menu.select'), onSelect: () => { actions.toggleSelect(shortcut); state.focusTarget?.focus() } },
      { label: count > 1 ? t('menu.removeCount', { count }) : t('menu.remove'), danger: true, separator: true, onSelect: () => actions.removeWebsites(count > 1 ? [...actions.selection] : [shortcut.id]) },
    ]
  }
  if (state.target === 'clock') return [{ label: t('menu.clockSettings'), onSelect: () => actions.openSettings('component-settings') }]
  if (state.target === 'search') return [{ label: t('menu.searchSettings'), onSelect: () => actions.openSettings('search-settings') }]
  return [
    { label: t('shortcuts.add'), onSelect: actions.addWebsite },
    { label: t('groups.add'), onSelect: actions.addGroup },
    { label: t('edit.addWidget'), onSelect: () => actions.openSettings('widgets') },
    ...(actions.showGroupTitles ? [{ label: t('settings.bookmarkTitles'), onSelect: actions.showGroupTitles }] : []),
    { label: t(actions.theme === 'light' ? 'menu.darkMode' : 'menu.lightMode'), separator: true, onSelect: actions.toggleTheme },
    { label: t('menu.desktopSettings'), onSelect: () => actions.openSettings('wallpaper-settings') },
  ]
}

export function AppMenu({ state, actions, t, onClose }: { state: MenuState; actions: Omit<MenuActions, 'selection'>; t: Translate; onClose: () => void }) {
  const selection = useGesture(current => current.edit.selection)
  return <ContextMenu x={state.x} y={state.y} items={menuItems(state, { ...actions, selection }, t)} onClose={onClose} returnFocus={state.focusTarget} />
}
