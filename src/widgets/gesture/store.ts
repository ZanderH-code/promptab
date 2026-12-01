import { useSyncExternalStore } from 'react'
import { createStore } from 'zustand/vanilla'
import type { Carry, EditState, GridId, Group, GroupId, Layout, SiteId, Slot } from '../../core/gesture/types'
import type { Shortcut } from '../../core/model'
import type { ContextMenuEvent } from '../ShortcutGridContent'

/**
 * The gesture state every website grid and folder dialog draws from. This module is all the startup
 * bundle carries; the machine, the geometry and the drag rendering live in `./engine`, which loads the
 * first time a pointer or focus reaches a grid.
 */

/** What one website grid lends the engine: its data and the app callbacks effects run through. */
export type GridBinding = {
  root: { readonly current: HTMLElement | null }
  groups: Group[]
  language: 'en' | 'zh-CN'
  newFolder: string
  shortcut: (id: string) => Shortcut | undefined
  groupName: (id: string) => string
  onGroups: (update: (groups: Group[]) => Group[]) => void
  onContextMenu: (event: ContextMenuEvent, shortcut: Shortcut) => void
  onCloseMenu: () => void
  onEdit: (shortcut: Shortcut) => void
}

/**
 * What the grid draws for the gesture, replaced only when it changes, so a pointer move re-renders
 * nothing but the floating copy. `slot` is the placeholder's slot (null: where the websites were).
 */
export type View = {
  readonly grid: GridId; readonly carry: Carry; readonly mode: 'held' | 'drag' | 'placing'
  readonly slot: Slot | null; readonly merge: SiteId | null; readonly into: GroupId | null
}

export type GestureState = {
  edit: EditState
  layout: Layout
  view: View | null
  /** The open folder dialog. A drag that leaves it parks it, hidden but mounted, until the gesture ends. */
  folder: { grid: GridId; group: GroupId } | null
  parked: GroupId | null
  /** The groups after a committed edit, shown until the saved groups come back. */
  pending: Group[] | null
}

export const gestureStore = createStore<GestureState>(() => ({
  edit: { gesture: { phase: 'idle' }, selection: new Set() },
  layout: { cells: [], folders: [], headers: [], targets: [], dialog: null },
  view: null, folder: null, parked: null, pending: null,
}))

export function useGesture<T>(select: (state: GestureState) => T): T {
  return useSyncExternalStore(gestureStore.subscribe, () => select(gestureStore.getState()))
}

const grids = new Map<GridId, { current: GridBinding }>()
export function registerGrid(grid: GridId, binding: { current: GridBinding }) {
  grids.set(grid, binding)
  return () => { grids.delete(grid) }
}
export const bindingOf = (grid: GridId | undefined) => grid ? grids.get(grid)?.current : undefined
export const bindings = () => [...grids.values()].map(binding => binding.current)

export const openFolder = (grid: GridId, group: GroupId | null) => gestureStore.setState({ folder: group ? { grid, group } : null })
export const clearPending = () => { if (gestureStore.getState().pending) gestureStore.setState({ pending: null }) }

type Engine = typeof import('./engine')
let engine: Engine | undefined, loading: Promise<Engine> | undefined
export const loadEngine = () => loading ??= import('./engine').then(module => (engine = module))
/** The engine if it has loaded; a gesture only exists once it has. */
export const loadedEngine = () => engine

export const strings = {
  en: {
    pickedUp: (name: string) => `Picked up ${name}.`,
    overPosition: (position: number) => `Over position ${position}.`,
    overFolder: (name: string) => `Over folder ${name}.`,
    dropped: (name: string) => `Dropped ${name}.`,
    cancelled: 'Dragging cancelled.',
    instructions: 'Press Space to pick up, use the arrow keys to move, Space to drop and Escape to cancel.',
  },
  'zh-CN': {
    pickedUp: (name: string) => `已拿起 ${name}。`,
    overPosition: (position: number) => `位于第 ${position} 个位置。`,
    overFolder: (name: string) => `位于文件夹 ${name}。`,
    dropped: (name: string) => `已放下 ${name}。`,
    cancelled: '已取消拖动。',
    instructions: '按空格键拿起，使用方向键移动，按空格键放下，按 Esc 取消。',
  },
}
export const LIVE_ID = 'mnt-gesture-live', HELP_ID = 'mnt-gesture-help'

/** The live region and the keyboard instructions every tile's link points at; created once, outside React. */
export function ensureAnnouncer(language: GridBinding['language']) {
  let live = document.getElementById(LIVE_ID), help = document.getElementById(HELP_ID)
  if (!live) {
    live = Object.assign(document.createElement('div'), { id: LIVE_ID, className: 'visually-hidden' })
    live.setAttribute('aria-live', 'assertive')
    live.setAttribute('aria-atomic', 'true')
    help = Object.assign(document.createElement('div'), { id: HELP_ID, hidden: true })
    document.body.append(live, help)
  }
  help!.textContent = strings[language].instructions
}
