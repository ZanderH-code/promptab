import { Pencil, X } from 'lucide-react'
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { applyEdit } from '../../core/gesture/applyEdit'
import { placeables, placeableTargets } from '../../core/gesture/resolveTarget'
import { DWELL_MS, LONG_PRESS_MS, step } from '../../core/gesture/step'
import type { Announcement, Gesture, GestureEvent, GridId, Group, GroupId, Key, Layout, Point, PointerInput, Rect, SiteId, Slot, Target } from '../../core/gesture/types'
import { bindingOf, bindings, gestureStore, gridIds, LIVE_ID, openFolder, strings, useGesture, type GestureState, type GridBinding, type PendingEdit, type View } from './store'

/**
 * The gesture engine: runs the pure machine, turns pointer and keyboard input into its events, runs its
 * effects through the grid's callbacks, and draws the drag. Loaded on first contact with a grid.
 */

/** The pressed tile: which website, its size and where in it the pointer grabbed. The floating copy shows that website and keeps both. */
const lift = { id: '', width: 0, height: 0, grab: { x: 0, y: 0 } }
/** Where the floating copy was when a drag ended: the grid slides the dropped tile in from there. */
const dropped: { id: string; rect: DOMRect | null } = { id: '', rect: null }
const LIFT = 1.06
const KEYS: Record<string, Key> = { ' ': 'Space', Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight' }
const phase = () => gestureStore.getState().edit.gesture.phase

/** Selection and multi-website copy; it ships with the engine, which is loaded whenever anything is selected. */
export const selectionStrings = {
  en: {
    selected: 'Selected', count: (count: number) => `${count} selected`, clear: 'Clear', cleared: 'Selection cleared.',
    websites: (count: number) => `${count} websites`,
  },
  'zh-CN': {
    selected: '已选择', count: (count: number) => `已选择 ${count} 个`, clear: '清除', cleared: '已清除选择。',
    websites: (count: number) => `${count} 个网站`,
  },
}

/** `carried` is how many websites the gesture moves: several are announced by count, not by the first one's name. */
function message(binding: GridBinding, announcement: Announcement, layout: Layout, gesture: Gesture, carried: number): string {
  const copy = strings[binding.language]
  const name = (id: SiteId) => carried > 1 ? selectionStrings[binding.language].websites(carried) : binding.shortcut(id)?.name ?? id
  const over = (target: Target | undefined): string => {
    if (target?.kind === 'remove' || target?.kind === 'edit') return gesture.phase === 'dragging' ? copy[target.kind === 'remove' ? 'overRemove' : 'overEdit'](name(gesture.carry[0])) : ''
    if (target?.kind === 'into') return copy.overFolder(binding.groupName(target.group))
    if (target?.kind !== 'slot') return ''
    const carry: readonly SiteId[] = 'carry' in gesture ? gesture.carry : []
    const cells = layout.cells.filter(cell => cell.group === target.slot.group && !carry.includes(cell.site))
    const index = cells.findIndex(cell => cell.site === target.slot.before)
    return copy.overPosition((index < 0 ? cells.length : index) + 1)
  }
  switch (announcement.key) {
    // A keyboard pick-up says where the website is, as each arrow press will.
    case 'pickedUp': {
      const picked = copy.pickedUp(name(announcement.item))
      return gesture.phase === 'placing' ? `${picked} ${over(placeableTargets(layout, gesture.carry)[gesture.cursor])}` : picked
    }
    case 'over': return over(announcement.target)
    case 'dropped': return copy.dropped(name(announcement.item))
    case 'cancelled': return copy.cancelled
  }
}

const sameSlot = (a: Slot | null, b: Slot | null) => a === b || (!!a && !!b && a.group === b.group && a.before === b.before)

/** The placeholder stays in its last slot while the pointer rests on a folder, a merge or the empty page. */
function viewOf(gesture: Gesture, layout: Layout, previous: View | null): View | null {
  let next: View
  if (gesture.phase === 'held') next = { grid: gesture.grid, carry: [gesture.item], mode: 'held', slot: null, merge: null, into: null }
  else if (gesture.phase === 'dragging') {
    const { target } = gesture
    const slot = target.kind === 'slot' ? target.slot : previous?.mode === 'drag' ? previous.slot : null
    next = { grid: gesture.grid, carry: gesture.carry, mode: 'drag', slot, merge: target.kind === 'merge' ? target.onto : null, into: target.kind === 'into' ? target.group : null }
  } else if (gesture.phase === 'placing') {
    const target = placeableTargets(layout, gesture.carry)[gesture.cursor]
    next = { grid: gesture.grid, carry: gesture.carry, mode: 'placing', slot: target?.kind === 'slot' ? target.slot : null, merge: null, into: target?.kind === 'into' ? target.group : null }
  } else return null
  const same = previous && previous.grid === next.grid && previous.mode === next.mode && previous.carry.join() === next.carry.join()
    && sameSlot(previous.slot, next.slot) && previous.merge === next.merge && previous.into === next.into
  return same ? previous : next
}

/** The grid's open folder dialog; a parked one is only kept mounted for the touch that left it. */
const dialogOf = (grid: GridId | undefined) => grid ? document.querySelector<HTMLElement>(`.mnt-folder-dialog[data-grid="${CSS.escape(grid)}"]:not([data-parked])`) : null
/** The grid's own tiles: two grids on a page can show the same websites. */
const scopesOf = (grid: GridId | undefined) => [bindingOf(grid)?.root.current, dialogOf(grid)].filter(scope => !!scope)
const linkOf = (grid: GridId | undefined, id: string, settledOnly = false) => {
  for (const scope of scopesOf(grid)) {
    const link = scope.querySelector<HTMLElement>(`[data-sortable-id="${CSS.escape(id)}"]${settledOnly ? ':not([data-dragging])' : ''} a`)
    if (link) return link
  }
}
const gridOf = (gesture: Gesture) => gesture.phase === 'idle' ? undefined : gesture.grid

/** What a grid draws: its saved groups with the edits not yet saved applied in order. */
export const shown = (groups: Group[], pending: readonly PendingEdit[]) => pending.reduce((current, { edit }) => applyEdit(current, edit), groups)

/** Steps the machine, then runs its effects through the grid that owns the gesture. */
export function dispatch(event: GestureEvent, now = performance.now()) {
  const before = gestureStore.getState()
  const [edit, effects] = step(before.edit, event, before.layout, now)
  const grid = gridOf(before.edit.gesture) ?? gridOf(edit.gesture) ?? ('grid' in event ? event.grid : event.type === 'key' ? event.focus?.grid : undefined)
  const binding = bindingOf(grid)
  const patch: Partial<GestureState> = { edit, view: viewOf(edit.gesture, before.layout, before.view) }
  if (edit.gesture.phase === 'idle') patch.parked = null
  for (const effect of effects) {
    const shortcut = 'item' in effect ? binding?.shortcut(effect.item) : undefined
    switch (effect.kind) {
      case 'commit': {
        if (!binding) break
        // The edit was made on what the grid shows, which may hold edits still saving. One that changes
        // nothing there (a drop back in place) leaves no empty undo step.
        const base = shown(binding.groups, before.pending)
        if (applyEdit(base, effect.edit) === base) break
        const entry: PendingEdit = { edit: effect.edit, saved: false }
        patch.pending = [...before.pending, entry]
        binding.onGroups(groups => {
          gestureStore.setState(state => ({ pending: state.pending.map(pending => pending === entry ? { ...entry, saved: true } : pending) }))
          return applyEdit(groups, effect.edit)
        })
        break
      }
      case 'menu':
        if (shortcut) binding!.onContextMenu({ clientX: effect.at.x, clientY: effect.at.y, focusTarget: linkOf(grid, effect.item), preventDefault() {}, stopPropagation() {} }, shortcut)
        break
      case 'closeMenu': binding?.onCloseMenu(); break
      case 'closeFolder': {
        const open = before.folder
        if (open) { patch.folder = null; if (edit.gesture.phase !== 'idle') patch.parked = open }
        break
      }
      case 'editor': if (shortcut) binding!.onEdit(shortcut); break
      case 'haptic':
        try { navigator.vibrate?.(effect.at === 'merge' ? 20 : 10) } catch { /* Unsupported or blocked: haptics are a nicety. */ }
        break
      case 'announce': {
        const live = document.getElementById(LIVE_ID)
        // A drop ends the gesture: what it carried is in the one before.
        const carry = [edit.gesture, before.edit.gesture].find(gesture => 'carry' in gesture)
        if (live && binding) live.textContent = message(binding, effect.message, before.layout, edit.gesture, carry && 'carry' in carry ? carry.carry.length : 1)
        break
      }
    }
  }
  gestureStore.setState(patch)
  if (edit.selection !== before.edit.selection) selectionChanged(edit.selection, event.type !== 'sync' && before.edit.gesture.phase === 'idle')
}

let unwatch: (() => void) | undefined
/**
 * While websites are selected, Escape or a click on the bare page clears them. A click that closes a
 * menu or a dialog only closes it. `announce` says the new count, for a change the person made.
 */
function selectionChanged(selection: ReadonlySet<SiteId>, announce: boolean) {
  const live = document.getElementById(LIVE_ID), language = bindings()[0]?.language ?? 'en'
  if (announce && live) live.textContent = selection.size ? selectionStrings[language].count(selection.size) : selectionStrings[language].cleared
  if (!selection.size) { unwatch?.(); unwatch = undefined; return }
  if (unwatch) return
  const layered = () => !!document.querySelector('.context-menu, .modal-backdrop, [role="dialog"], .drawer.sd:not(.is-collapsed)')
  let closing = false
  const onKey = (event: KeyboardEvent) => {
    const typing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
    if (event.key === 'Escape' && !event.defaultPrevented && !typing && phase() === 'idle' && !layered()) {
      event.preventDefault()
      dispatch({ type: 'clearSelection' })
    }
  }
  const onDown = () => { closing = layered() }
  const onClick = (event: MouseEvent) => {
    const bare = event.target instanceof Element && !event.target.closest('a, button, input, select, textarea, label, [role="menu"], [role="dialog"], [data-sortable-id], .mnt-selection, .drawer.sd')
    if (bare && !closing && phase() === 'idle') dispatch({ type: 'clearSelection' })
  }
  window.addEventListener('keydown', onKey)
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('click', onClick)
  unwatch = () => {
    window.removeEventListener('keydown', onKey)
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('click', onClick)
  }
}

/** "3 selected" and Clear, at the top of the grid that holds the selection, in the flow so it covers nothing. */
export function SelectionBar({ grid, language, count }: { grid: GridId; language: GridBinding['language']; count: number }) {
  const copy = selectionStrings[language]
  const label = copy.count(count)
  const clear = () => {
    const selected = [...gestureStore.getState().edit.selection]
    const root = bindingOf(grid)?.root.current ?? null
    const target = scopesOf(grid).map(scope => scope.querySelector<HTMLElement>('[data-sortable-id][data-selected] a')).find(Boolean)
      ?? selected.map(id => linkOf(grid, id) ?? folderOf(grid, id)).find(Boolean)
      ?? root
    dispatch({ type: 'clearSelection' })
    if (target) {
      if (target === root && !target.hasAttribute('tabindex')) target.tabIndex = -1
      target.focus({ preventScroll: true })
    }
  }
  return <div className="mnt-selection" role="group" aria-label={label}><span>{label}</span><button type="button" onClick={clear}>{copy.clear}</button></div>
}

/** A grid that unmounts or stops taking gestures: end the gesture it owns, close its folder, and drop an orphaned selection. */
export function release(grid: GridId) {
  if (gridOf(gestureStore.getState().edit.gesture) === grid) dispatch({ type: 'cancel' })
  const { folder, parked, edit: { selection } } = gestureStore.getState()
  if (folder?.grid === grid || parked?.grid === grid) gestureStore.setState({ folder: folder?.grid === grid ? null : folder, parked: parked?.grid === grid ? null : parked })
  if (selection.size) {
    const visible = gridIds().filter(id => id !== grid).flatMap(id => {
      const b = bindingOf(id)!
      const groups = b.source === 'all' ? b.groups : b.groups.filter(group => group.id === b.source)
      return groups.flatMap(group => group.items.map(item => item.id as SiteId))
    })
    if (!visible.some(id => selection.has(id))) dispatch({ type: 'clearSelection' })
  }
}

/** The saved groups changed (a delete, an undo, another tab): a website that is gone stops being carried or selected. */
export function sync() {
  const { edit: { gesture, selection } } = gestureStore.getState()
  if (gesture.phase === 'idle' && !selection.size) return
  const present = new Set(bindings().flatMap(binding => binding.groups.flatMap(group => group.items.map(item => item.id as SiteId))))
  dispatch({ type: 'sync', present })
}

/** A node's rect where its layout puts it, without the translate a reflow animation has on it. */
function settled(node: Element, shift = { x: 0, y: 0 }): Rect {
  const { left, top, right, bottom } = node.getBoundingClientRect()
  return { left: left - shift.x, top: top - shift.y, right: right - shift.x, bottom: bottom - shift.y }
}
function translateOf(node: HTMLElement) {
  const transform = getComputedStyle(node).transform
  const matrix = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform) : null
  return { x: matrix?.m41 ?? 0, y: matrix?.m42 ?? 0 }
}

/** Reads the targets from the DOM: the grid's tiles, folders and headers, the open folder dialog's tiles and the drop targets. */
export function measure(grid: GridId | undefined) {
  const root = bindingOf(grid)?.root.current
  if (!root) return
  const carry = gestureStore.getState().view?.carry ?? []
  const dialog = dialogOf(grid)
  const cells: Layout['cells'][number][] = []
  for (const scope of dialog ? [root, dialog] : [root]) {
    for (const node of scope.querySelectorAll<HTMLElement>('[data-sortable-id], .mnt-drop-placeholder')) {
      const site = (node.dataset.sortableId ?? carry[0]) as SiteId | undefined
      const group = node.closest<HTMLElement>('[data-group]')?.dataset.group as GroupId | undefined
      if (node.dataset.dragging === 'hidden' || !site || !group) continue
      const shift = translateOf(node), icon = node.querySelector('.shortcut-icon'), rect = settled(node, shift)
      cells.push({ site, group, rect, icon: icon ? settled(icon, shift) : rect })
    }
  }
  const of = (selector: string, group: (node: HTMLElement) => string | undefined) => Array.from(root.querySelectorAll<HTMLElement>(selector))
    .flatMap(node => { const id = group(node); return id ? [{ group: id as GroupId, rect: settled(node) }] : [] })
  gestureStore.setState({ layout: {
    cells,
    folders: of('button.mnt-folder[data-folder]', node => node.dataset.folder),
    headers: of('[data-drop-group] > .mnt-group-title', node => node.parentElement?.dataset.dropGroup),
    targets: Array.from(document.querySelectorAll<HTMLElement>(`.mnt-drop-targets[data-grid="${CSS.escape(grid!)}"] [data-target]`), node => ({ kind: node.dataset.target as 'remove' | 'edit', rect: settled(node) })),
    dialog: dialog?.dataset.folder ? { group: dialog.dataset.folder as GroupId, rect: settled(dialog) } : null,
  } })
}

/**
 * Swallows the click a drag or long press leaves behind, from the moment the tile lifts: a slow page can
 * deliver it before the release. Call the returned function at the release; a fresh press then starts clean.
 */
function suppressClick() {
  let released = false, timer = 0
  const block = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); if (released) cleanup() }
  const fresh = () => { if (released) cleanup() }
  const cleanup = () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('click', block, true)
      document.removeEventListener('pointerdown', fresh, true)
    }
    clearTimeout(timer)
  }
  document.addEventListener('click', block, true)
  document.addEventListener('pointerdown', fresh, true)
  return () => { released = true; timer = window.setTimeout(cleanup, 400) }
}

/** The folder tile `item` now sits in, when its group shows as a folder. */
function folderOf(grid: GridId, item: SiteId) {
  const binding = bindingOf(grid)
  const group = binding && shown(binding.groups, gestureStore.getState().pending).find(candidate => candidate.items.some(entry => entry.id === item))
  return group ? binding.root.current?.querySelector<HTMLElement>(`button.mnt-folder[data-folder="${CSS.escape(group.id)}"]`) : null
}

/** A moved node loses focus and a dropped one may be new: give focus back to the website that moved, or the folder it went into. */
function restoreFocus(grid: GridId, item: SiteId) {
  let tries = 0
  const tick = () => {
    const active = document.activeElement
    if (!bindingOf(grid) || (active && active !== document.body && !active.closest('[data-parked], [data-dragging="hidden"]'))) return
    const link = linkOf(grid, item, true) ?? folderOf(grid, item)
    if (link) link.focus({ preventScroll: true })
    else if (++tries < 30) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function scrollerOf(node: HTMLElement | null | undefined): HTMLElement {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el
  }
  return document.scrollingElement as HTMLElement
}

const setLift = (id: SiteId, rect: DOMRect, grab: Point) => Object.assign(lift, { id, width: rect.width, height: rect.height, grab })

/**
 * Follows one pointer from press to release. Touch is read from touch events, which stay bound to the
 * pressed node, so that node must stay mounted (hidden at most) until the finger lifts. `at` is when the
 * pointer went down: the first press may wait for this module to load, and the long press counts from then.
 */
export function press(grid: GridId, item: SiteId, input: PointerInput, pointerId: number, start: Point, rect: DOMRect, at: number, touched: EventTarget = window) {
  if (phase() !== 'idle') return
  setLift(item, rect, { x: start.x - rect.left, y: start.y - rect.top })
  measure(grid)
  dispatch({ type: 'press', grid, item, input, point: start }, at)
  let point = start, longTimer = 0, dwellTimer = 0, frame = 0, scrolledAt = 0
  let lifted: (() => void) | undefined
  let scroller: HTMLElement | undefined
  /** Every end of a drag goes through here, so the dropped tile can start from the floating copy. */
  const send = (event: GestureEvent) => {
    if (event.type !== 'move' && event.type !== 'dwell' && phase() === 'dragging') Object.assign(dropped, { id: item, rect: document.querySelector('.mnt-drag-float')?.getBoundingClientRect() ?? null })
    dispatch(event)
  }
  // Scroll the page while the pointer rests near its top or bottom edge, by time rather than by frame,
  // so a slow machine scrolls as far: up to 48px every 50ms, faster the closer the pointer is to the edge.
  const autoscroll = () => {
    cancelAnimationFrame(frame)
    if (phase() !== 'dragging') return
    scroller ??= scrollerOf(bindingOf(grid)?.root.current)
    const box = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect()
    // The drop targets cover the top edge: the page scrolls up just below them, never while over them.
    const bar = Math.max(0, ...gestureStore.getState().layout.targets.map(target => target.rect.bottom))
    const top = Math.max(box.top, bar), bottom = Math.min(box.bottom, innerHeight), edge = 48
    const speed = point.y > bottom - edge ? Math.min(point.y - bottom + edge, edge) : point.y < bar ? 0 : point.y < top + edge ? -Math.min(top + edge - point.y, edge) : 0
    if (!speed) { scrolledAt = 0; return }
    const now = performance.now(), elapsed = scrolledAt ? Math.min(now - scrolledAt, 50) : 16
    const before = scroller.scrollTop
    scroller.scrollTop += Math.round(speed * elapsed / 50) || Math.sign(speed)
    scrolledAt = now
    if (scroller.scrollTop !== before) { measure(grid); send({ type: 'move', point }) }
    frame = requestAnimationFrame(autoscroll)
  }
  const move = (next: Point, event: Event) => {
    point = next
    send({ type: 'move', point })
    const now = phase()
    // Once held, the finger owns the page: a cancelled touchmove keeps the browser from scrolling.
    if (event.cancelable && (now === 'held' || now === 'dragging')) event.preventDefault()
    if (now === 'dragging') autoscroll()
  }
  const onPointerMove = (event: PointerEvent) => { if (event.pointerId === pointerId) move({ x: event.clientX, y: event.clientY }, event) }
  // The finger that pressed: the first one still down when the touch is first seen. Others are ignored.
  let finger: number | undefined
  const onTouchMove = (event: TouchEvent) => {
    const touch = finger === undefined ? event.touches[0] : [...event.touches].find(candidate => candidate.identifier === finger)
    if (!touch) return
    finger = touch.identifier
    move({ x: touch.clientX, y: touch.clientY }, event)
  }
  const onEnd = (event: Event) => {
    if (event instanceof PointerEvent && event.pointerId !== pointerId) return
    if ('changedTouches' in event) {
      const { touches, changedTouches } = event as TouchEvent
      if (finger === undefined ? touches.length > 0 : ![...changedTouches].some(touch => touch.identifier === finger)) return
    }
    const binding = bindingOf(grid)
    send(event.type.endsWith('cancel') ? { type: 'cancel' } : { type: 'release', point, folder: { id: crypto.randomUUID() as GroupId, name: binding?.newFolder ?? '' } })
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || phase() !== 'dragging') return
    event.preventDefault(); event.stopPropagation()
    send({ type: 'key', key: 'Escape' })
  }
  const onScroll = () => { if (phase() === 'dragging') measure(grid) }
  // Touch events go to the node the finger went down on even once it leaves the document (an icon
  // swapped for its fallback, a re-render), where they no longer bubble to the window: listen on it.
  const touch = input === 'touch', follow = touch ? touched : window
  const listeners: [EventTarget, string, EventListener, AddEventListenerOptions][] = [
    [follow, touch ? 'touchmove' : 'pointermove', (touch ? onTouchMove : onPointerMove) as EventListener, { passive: false }],
    [follow, touch ? 'touchend' : 'pointerup', onEnd, {}],
    [follow, touch ? 'touchcancel' : 'pointercancel', onEnd, {}],
    [window, 'keydown', onKey as EventListener, { capture: true }],
    [window, 'scroll', onScroll, { capture: true, passive: true }],
  ]
  for (const [target, type, listener, options] of listeners) target.addEventListener(type, listener, options)
  // Timers can fire a hair early, and the machine ignores a long press that is not yet due.
  if (input !== 'mouse') longTimer = window.setTimeout(() => send({ type: 'longPress' }), at + LONG_PRESS_MS - performance.now() + 4)
  let last = gestureStore.getState().edit.gesture
  const unsubscribe = gestureStore.subscribe(({ edit: { gesture } }) => {
    if (gesture.phase === 'dragging' && gesture.pending && (last.phase !== 'dragging' || last.pending !== gesture.pending)) {
      // Re-armed for every new pending target; the machine ignores a dwell that is not yet due.
      window.clearTimeout(dwellTimer)
      dwellTimer = window.setTimeout(() => send({ type: 'dwell' }), DWELL_MS[gesture.pending.target.kind === 'merge' ? 'merge' : 'slot'] + 4)
    }
    if (gesture.phase === 'held' || gesture.phase === 'dragging') lifted ??= suppressClick()
    last = gesture
    if (gesture.phase !== 'idle') return
    unsubscribe()
    for (const [target, type, listener, options] of listeners) target.removeEventListener(type, listener, options)
    window.clearTimeout(longTimer); window.clearTimeout(dwellTimer); cancelAnimationFrame(frame)
    if (lifted) { lifted(); restoreFocus(grid, item) }
  })
}

/** Space on a focused tile: arrows move the insertion point, Space, Enter or Tab drop, Escape or a click cancels. */
export function pickUp(grid: GridId, item: SiteId, rect: DOMRect) {
  if (phase() !== 'idle') return
  setLift(item, rect, { x: rect.width / 2, y: rect.height / 2 })
  measure(grid)
  dispatch({ type: 'key', key: 'Space', focus: { grid, item } })
  if (phase() !== 'placing') return
  const onKey = (event: KeyboardEvent) => {
    const key = KEYS[event.key]
    if (!key) return
    event.preventDefault(); event.stopPropagation()
    dispatch({ type: 'key', key })
  }
  const onPointer = () => { suppressClick()(); dispatch({ type: 'cancel' }) }
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('pointerdown', onPointer, true)
  const unsubscribe = gestureStore.subscribe(({ edit: { gesture } }) => {
    if (gesture.phase !== 'idle') return
    unsubscribe()
    window.removeEventListener('keydown', onKey, true)
    document.removeEventListener('pointerdown', onPointer, true)
    restoreFocus(grid, item)
  })
}

/** The grid showing `item`: the one holding `near`, the menu's origin, if any. */
function holderOf(item: SiteId, near?: Element) {
  const holders = gridIds().filter(grid => bindingOf(grid)!.groups.some(group => group.items.some(entry => entry.id === item)))
  return holders.find(grid => near && scopesOf(grid).some(scope => scope.contains(near))) ?? holders.find(grid => linkOf(grid, item)) ?? holders[0]
}

/**
 * "Move to…" from a menu: the grid showing `item` enters placing. A grid that is still mounting (edit mode
 * just ended) is waited for, and an open folder closes first so every target on the page can be reached.
 * The grid is resolved once: `near` leaves the page with the folder it was in.
 */
export function placeItem(item: SiteId, near?: Element, tries = 0, grid = holderOf(item, near)) {
  if (phase() !== 'idle') return
  const retry = () => { if (tries < 30) requestAnimationFrame(() => placeItem(item, near, tries + 1, grid)) }
  if (!grid) return retry()
  if (gestureStore.getState().folder?.grid === grid) { openFolder(grid, null); return retry() }
  measure(grid)
  dispatch({ type: 'moveTo', grid, item })
  if (phase() !== 'placing') return
  let frame = 0
  const onKey = (event: KeyboardEvent) => {
    const key = KEYS[event.key]
    // A focused marker or Cancel takes Enter and Space itself; anywhere else they never drop the website.
    if (!key || key === 'Enter' || key === 'Space') return
    event.preventDefault(); event.stopPropagation()
    if (key !== 'Tab') return dispatch({ type: 'key', key })
    // Tab, either way, only walks between the current marker and Cancel.
    const layer = document.querySelector('.mnt-placing')
    const marker = layer?.querySelector<HTMLElement>('[data-current]'), cancel = layer?.querySelector<HTMLElement>('.mnt-placing-banner button')
    const next = document.activeElement === marker ? cancel : marker
    next?.focus()
  }
  // A tap anywhere but a target cancels, and does nothing else: a website tapped by mistake does not open.
  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('.mnt-placing')) return
    event.preventDefault(); event.stopPropagation()
    dispatch({ type: 'cancel' })
  }
  // A right click cancels too, and opens no menu over the markers.
  const onMenu = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); dispatch({ type: 'cancel' }) }
  const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => measure(grid)) }
  const listeners: [EventTarget, string, EventListener, AddEventListenerOptions][] = [
    [window, 'keydown', onKey as EventListener, { capture: true }],
    [document, 'click', onClick as EventListener, { capture: true }],
    [document, 'contextmenu', onMenu as EventListener, { capture: true }],
    [window, 'scroll', onScroll, { capture: true, passive: true }],
    [window, 'resize', onScroll, {}],
  ]
  for (const [target, type, listener, options] of listeners) target.addEventListener(type, listener, options)
  const unsubscribe = gestureStore.subscribe(({ edit: { gesture } }) => {
    if (gesture.phase !== 'idle') return
    unsubscribe()
    for (const [target, type, listener, options] of listeners) target.removeEventListener(type, listener, options)
    cancelAnimationFrame(frame)
    restoreFocus(grid, item)
  })
}

const placingStrings = {
  en: {
    banner: 'Tap where to place it', cancel: 'Cancel',
    at: (position: number, group: string | null) => group ? `Place at position ${position} in ${group}` : `Place at position ${position}`,
    into: (name: string) => `Move into ${name}`,
    end: (name: string) => `Place at the end of ${name}`,
  },
  'zh-CN': {
    banner: '点按要放置的位置', cancel: '取消',
    at: (position: number, group: string | null) => group ? `放在${group}的第 ${position} 位` : `放在第 ${position} 位`,
    into: (name: string) => `移到${name}`,
    end: (name: string) => `放在${name}的末尾`,
  },
}

/**
 * "Move to…" without a drag: a button at every slot, folder and empty group, and over each shown
 * group's header (its end), under a banner with Cancel. Focus follows the cursor the arrow keys move.
 */
function PlacingLayer({ grid }: { grid: GridId }) {
  const layout = useGesture(state => state.layout)
  const gesture = useGesture(state => state.edit.gesture)
  const root = useRef<HTMLDivElement>(null)
  const cursor = gesture.phase === 'placing' ? gesture.cursor : -1
  useLayoutEffect(() => { root.current?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)?.focus() }, [cursor])
  useLayoutEffect(() => {
    document.documentElement.dataset.placing = ''
    return () => { delete document.documentElement.dataset.placing }
  }, [])
  const binding = bindingOf(grid)
  if (gesture.phase !== 'placing' || !binding) return null
  const copy = placingStrings[binding.language]
  const list = placeables(layout, gesture.carry)
  const groups = [...new Set(layout.cells.map(cell => cell.group))]
  // Outlines sit just outside the tile or header, clear of its text.
  const box = (rect: Rect): CSSProperties => ({ left: rect.left - 4, top: rect.top - 4, width: rect.right - rect.left + 8, height: rect.bottom - rect.top + 8 })
  const place = (index: number) => () => dispatch({ type: 'place', index })
  const targets = list.map(({ target, anchor }, index) => {
    const common = { key: index, type: 'button' as const, 'data-index': index, 'data-current': index === cursor || undefined, tabIndex: index === cursor ? 0 : -1, onClick: place(index) }
    if (target.kind === 'into') {
      const rect = [...layout.folders, ...layout.headers].find(tile => tile.group === target.group)!.rect
      return <button {...common} className="mnt-place-into" style={box(rect)} aria-label={copy.into(binding.groupName(target.group))} />
    }
    if (target.kind !== 'slot') return null
    const cells = layout.cells.filter(cell => cell.group === target.slot.group && !gesture.carry.includes(cell.site))
    const position = target.slot.before ? cells.findIndex(cell => cell.site === target.slot.before) : cells.length
    const cell = cells[Math.min(position, cells.length - 1)] ?? layout.cells.find(candidate => candidate.group === target.slot.group)!
    const height = (cell.rect.bottom - cell.rect.top) * 0.8
    return <button {...common} className="mnt-place-slot" style={{ left: anchor.x - 12, top: anchor.y - height / 2, height }}
      aria-label={copy.at(position + 1, groups.length > 1 ? binding.groupName(target.slot.group) : null)} />
  })
  // A shown group's header puts the websites at its end, for a tap that misses the markers.
  const headers = layout.headers.flatMap(({ group, rect }) => {
    const end = list.findIndex(({ target }) => target.kind === 'slot' && target.slot.group === group && target.slot.before === null)
    return end < 0 ? [] : [<button key={`header-${group}`} type="button" tabIndex={-1} className="mnt-place-into" style={box(rect)} aria-label={copy.end(binding.groupName(group))} onClick={place(end)} />]
  })
  // The banner comes after the markers, so Tab from the current marker reaches Cancel.
  return <div ref={root} className="mnt-placing">
    {headers}
    {targets}
    <div className="mnt-placing-banner"><span>{copy.banner}</span><button type="button" onClick={() => dispatch({ type: 'cancel' })}>{copy.cancel}</button></div>
  </div>
}

type Placed = Map<string, { x: number; y: number }>

/**
 * Slides tiles from where they were drawn to where a reflow put them, then hands the new positions to
 * the machine. Positions are kept relative to the grid (the dialog's are fixed), so a scroll moves nothing.
 */
export function flip(grid: GridId, placed: Placed, reducedMotion: boolean, tracking: boolean): Placed {
  const root = bindingOf(grid)?.root.current
  if (!root) return placed
  const dialog = dialogOf(grid)
  const selector = '[data-sortable-id], .mnt-drop-placeholder'
  const nodes = [...root.querySelectorAll<HTMLElement>(selector), ...(dialog?.querySelectorAll<HTMLElement>(selector) ?? [])]
  const frame = root.getBoundingClientRect()
  const origin = (el: HTMLElement) => el.closest('.mnt-folder-dialog') ? { x: 0, y: 0 } : { x: frame.left, y: frame.top }
  const keyOf = (el: HTMLElement) => el.dataset.sortableId ?? 'placeholder'
  const landed = dropped.rect && nodes.find(el => el.dataset.sortableId === dropped.id)
  if (dropped.rect && landed) {
    const from = origin(landed)
    placed.set(dropped.id, { x: dropped.rect.left - from.x, y: dropped.rect.top - from.y })
  }
  dropped.rect = null
  for (const el of nodes) { el.style.transition = 'none'; el.style.transform = '' }
  const next: Placed = new Map()
  for (const el of nodes) {
    const rect = el.getBoundingClientRect(), at = { x: rect.left - origin(el).x, y: rect.top - origin(el).y }
    if (!rect.width) continue
    next.set(keyOf(el), at)
    const was = placed.get(keyOf(el))
    if (!reducedMotion && was && (was.x !== at.x || was.y !== at.y)) el.style.transform = `translate(${was.x - at.x}px, ${was.y - at.y}px)`
  }
  void root.offsetWidth
  for (const el of nodes) {
    el.style.transition = el.style.transform ? 'transform 180ms ease' : ''
    el.style.transform = ''
  }
  if (gridOf(gestureStore.getState().edit.gesture) === grid) measure(grid)
  return tracking ? next : new Map()
}

const hotOf = ({ edit: { gesture } }: GestureState) => gesture.phase === 'dragging' && (gesture.target.kind === 'remove' || gesture.target.kind === 'edit') ? gesture.target.kind : null

/**
 * Remove and Edit along the top of the page, only while a pointer drags. They are hidden from assistive
 * technology and never take focus: the menu offers both, and reaching one is announced.
 */
function DropTargets({ grid, canEdit }: { grid: GridId; canEdit: boolean }) {
  const hot = useGesture(hotOf)
  const copy = strings[bindingOf(grid)?.language ?? 'en']
  // Every measure reads the targets afresh, so they leave the layout with the bar.
  useLayoutEffect(() => measure(grid), [grid, canEdit])
  return <div className="mnt-drop-targets" data-grid={grid} aria-hidden="true">
    <div className="mnt-drop-target" data-target="remove" data-hot={hot === 'remove' || undefined}><span><X size={18} aria-hidden="true" />{copy.remove}</span></div>
    {canEdit && <div className="mnt-drop-target" data-target="edit" data-hot={hot === 'edit' || undefined}><span><Pencil size={16} aria-hidden="true" />{copy.edit}</span></div>}
  </div>
}

/**
 * The lifted copy of the carried website: under the pointer while dragging and held, over the insertion
 * point while placing with the keyboard, where a bar marks the gap. Positioned straight from the store
 * on every step, so it follows the pointer without a React render. A pointer drag also shows the drop targets.
 */
export function DragLayer({ grid, reducedMotion, render }: { grid: GridId; reducedMotion: boolean; render: (id: SiteId) => ReactNode }) {
  const view = useGesture(state => state.view?.grid === grid ? state.view : null)
  const menu = useGesture(({ edit: { gesture } }) => gesture.phase === 'placing' && gesture.via === 'menu')
  const float = useRef<HTMLDivElement>(null), marker = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!view) return
    const position = () => {
      const { edit: { gesture }, layout } = gestureStore.getState()
      let left: number, top: number
      if (gesture.phase === 'dragging' || gesture.phase === 'held') {
        const point = gesture.phase === 'held' ? gesture.origin : gesture.pointer
        left = point.x - lift.grab.x; top = point.y - lift.grab.y
      } else if (gesture.phase === 'placing') {
        const anchor = placeables(layout, gesture.carry)[gesture.cursor]?.anchor
        if (!anchor) return
        if (marker.current) marker.current.style.transform = `translate3d(${anchor.x - 2}px, ${anchor.y - lift.height / 2}px, 0)`
        // Hover over the gap, raised a little so the bar under it stays visible.
        left = anchor.x - lift.width / 2; top = anchor.y - lift.height * 0.75
      } else return
      if (float.current) float.current.style.transform = `translate3d(${left}px, ${top}px, 0)`
    }
    position()
    return gestureStore.subscribe(position)
  }, [view])
  if (!view) return null
  // Inside the page's main landmark, as the folder dialog is: its buttons are page content.
  if (menu) return createPortal(<PlacingLayer grid={grid} />, document.querySelector('.mnt-root') ?? document.body)
  return createPortal(<>
    {view.mode === 'drag' && <DropTargets grid={grid} canEdit={view.carry.length === 1} />}
    <div ref={float} className="mnt-drag-float" inert style={{ width: lift.width, height: lift.height }} data-stack={view.carry.length > 1 || undefined}>
      <div className="shortcut-wrap mnt-drag-overlay" aria-hidden="true" data-lifted={reducedMotion ? undefined : 'true'}
        style={reducedMotion ? undefined : { transform: `scale(${LIFT})`, transformOrigin: `${lift.grab.x}px ${lift.grab.y}px` }}>
        {render(view.carry.find(id => id === lift.id) ?? view.carry[0])}
        {view.carry.length > 1 && <span className="mnt-carry-count">{view.carry.length}</span>}
      </div>
    </div>
    {view.mode === 'placing' && !view.into && <div ref={marker} className="mnt-drop-marker" aria-hidden="true" style={{ height: lift.height }} />}
  </>, document.body)
}
