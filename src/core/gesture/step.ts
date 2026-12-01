import { inside, placeables, resolveTarget, sameTarget } from './resolveTarget'
import type { Carry, Edit, EditState, Effect, Gesture, GestureEvent, GridId, Key, Layout, NewFolder, Point, PointerInput, SiteId, Target } from './types'

export const LONG_PRESS_MS = 450
/** How far a pointer may move before it counts as a drag (mouse) or a scroll (touch, before the long press). */
export const SLOP: Record<PointerInput, number> = { mouse: 6, touch: 10, pen: 10 }
/** How long the pointer must rest on a new target before the grid shows it: reorder, then merge. */
export const DWELL_MS = { slot: 140, merge: 300 } as const

export const initialEditState: EditState = { gesture: { phase: 'idle' }, selection: new Set() }

type Result = [EditState, Effect[]]
type Dragging = Extract<Gesture, { phase: 'dragging' }>
type Placing = Extract<Gesture, { phase: 'placing' }>

const IDLE: Gesture = { phase: 'idle' }
const dwellFor = (target: Target) => target.kind === 'slot' ? DWELL_MS.slot : target.kind === 'merge' ? DWELL_MS.merge : 0
const announce = (message: Extract<Effect, { kind: 'announce' }>['message']): Effect => ({ kind: 'announce', message })
const CANCELLED = announce({ key: 'cancelled' })

/** The selection when `item` is in it, in visual order; otherwise just `item`. */
function carryFor(item: SiteId, selection: ReadonlySet<SiteId>, layout: Layout): Carry {
  if (!selection.has(item)) return [item]
  const shown = layout.cells.map(cell => cell.site).filter(site => selection.has(site))
  const ordered = [...new Set([...shown, ...selection])]
  return [ordered[0], ...ordered.slice(1)]
}

/** Follow the pointer. A target with a dwell waits as `pending` until a `dwell` event finds it due. */
function track(gesture: Dragging, point: Point, layout: Layout, now: number): [Dragging, Effect[]] {
  const target = resolveTarget(layout, point, gesture.carry)
  // A short screen can put the dialog under the drop targets; reaching one still means leaving the folder.
  const leaving = layout.dialog && (!inside(layout.dialog.rect, point) || target.kind === 'remove' || target.kind === 'edit')
  const effects: Effect[] = leaving ? [{ kind: 'closeFolder' }] : []
  const moved = { ...gesture, pointer: point }
  if (sameTarget(target, gesture.target)) return [{ ...moved, pending: null }, effects]
  // The drop targets are hidden from screen readers, so reaching one is announced.
  if (target.kind === 'remove' || target.kind === 'edit') effects.push(announce({ key: 'over', target }))
  if (dwellFor(target) === 0) return [{ ...moved, target, pending: null }, effects]
  if (gesture.pending && sameTarget(gesture.pending.target, target)) return [moved, effects]
  return [{ ...moved, pending: { target, since: now } }, effects]
}

function editFor(target: Target, ids: Carry, folder: NewFolder | null): Edit | null {
  switch (target.kind) {
    case 'slot': return { kind: 'move', ids, to: target.slot }
    case 'into': return { kind: 'into', ids, group: target.group }
    case 'remove': return { kind: 'remove', ids }
    case 'merge': return folder && { kind: 'merge', ids, onto: target.onto, folder }
    default: return null
  }
}

/** End a drag or placement on `target`. A commit clears the selection; `edit` opens the editor; `none` cancels. */
function drop(state: EditState, carry: Carry, target: Target, folder: NewFolder | null): Result {
  if (target.kind === 'edit') return [{ ...state, gesture: IDLE }, [{ kind: 'editor', item: carry[0] }]]
  const edit = editFor(target, carry, folder)
  if (!edit) return [{ ...state, gesture: IDLE }, [CANCELLED]]
  return [{ gesture: IDLE, selection: new Set() }, [{ kind: 'commit', edit }, { kind: 'haptic', at: 'drop' }, announce({ key: 'dropped', item: carry[0] })]]
}

function startDrag(state: EditState, grid: GridId, item: SiteId, input: PointerInput, point: Point, layout: Layout, now: number, effects: Effect[]): Result {
  const carry = carryFor(item, state.selection, layout)
  const [gesture, more] = track({ phase: 'dragging', grid, carry, input, pointer: point, target: { kind: 'none' }, pending: null }, point, layout, now)
  return [{ ...state, gesture }, [...effects, announce({ key: 'pickedUp', item }), ...more]]
}

function startPlacing(state: EditState, grid: GridId, item: SiteId, via: Placing['via'], layout: Layout): Result {
  const carry = carryFor(item, state.selection, layout)
  const targets = placeables(layout, carry).map(placeable => placeable.target)
  if (!targets.length) return [state, []]
  // Start on the slot the websites already occupy, so committing straight away changes nothing.
  const first = layout.cells.find(cell => carry.includes(cell.site))
  const next = first && layout.cells.slice(layout.cells.indexOf(first)).find(cell => cell.group === first.group && !carry.includes(cell.site))
  const cursor = first ? targets.findIndex(target => sameTarget(target, { kind: 'slot', slot: { group: first.group, before: next?.site ?? null } })) : -1
  return [{ ...state, gesture: { phase: 'placing', grid, carry, via, cursor: Math.max(cursor, 0) } }, [announce({ key: 'pickedUp', item })]]
}

/**
 * Left and right walk the visual order; up and down jump to the nearest target in the next row. Anchors
 * closer than half the shortest tile share a row: a scaled page measures one row a subpixel apart.
 */
function moveCursor(list: ReturnType<typeof placeables>, cursor: number, key: Key, layout: Layout): number {
  if (key === 'ArrowLeft') return Math.max(cursor - 1, 0)
  if (key === 'ArrowRight') return Math.min(cursor + 1, list.length - 1)
  const heights = [...layout.cells, ...layout.folders].map(({ rect }) => rect.bottom - rect.top)
  const row = heights.length ? Math.min(...heights) / 2 : 1
  const here = list[cursor].anchor, up = key === 'ArrowUp'
  const below = list.map(({ anchor }, index) => ({ index, dy: up ? here.y - anchor.y : anchor.y - here.y, dx: Math.abs(anchor.x - here.x) }))
    .filter(candidate => candidate.dy > row)
  if (!below.length) return cursor
  const next = Math.min(...below.map(candidate => candidate.dy))
  return below.filter(candidate => candidate.dy - next <= row).reduce((best, candidate) => candidate.dx < best.dx ? candidate : best).index
}

/** `placing` with its cursor inside `list`, which `step` has already made sure is not empty. */
function stepPlacing(state: EditState, placing: Placing, event: GestureEvent, layout: Layout): Result {
  const list = placeables(layout, placing.carry)
  const stay: Result = [state, []]
  if (event.type === 'place') return event.index >= 0 && event.index < list.length ? drop(state, placing.carry, list[event.index].target, null) : stay
  if (event.type !== 'key') return stay
  switch (event.key) {
    case 'Escape': return [{ ...state, gesture: IDLE }, [CANCELLED]]
    case 'Space': case 'Enter': case 'Tab': return drop(state, placing.carry, list[placing.cursor].target, null)
    default: {
      const cursor = moveCursor(list, placing.cursor, event.key, layout)
      if (cursor === placing.cursor) return stay
      return [{ ...state, gesture: { ...placing, cursor } }, [announce({ key: 'over', target: list[cursor].target })]]
    }
  }
}

/**
 * The whole edit interaction as one pure transition. Timers are events the adapter sends
 * (`longPress` after LONG_PRESS_MS, `dwell` after DWELL_MS); `now` lets stale ones be ignored.
 */
export function step(state: EditState, event: GestureEvent, layout: Layout, now: number): Result {
  const gesture = state.gesture
  if (gesture.phase !== 'placing') return transition(state, event, layout, now)
  // The layout can change under a placement (a reflow, a sync); keep the cursor on a real target.
  const count = placeables(layout, gesture.carry).length
  if (!count) {
    const [next, effects] = transition({ ...state, gesture: IDLE }, event, layout, now)
    return [next, [CANCELLED, ...effects]]
  }
  return transition({ ...state, gesture: { ...gesture, cursor: Math.min(gesture.cursor, count - 1) } }, event, layout, now)
}

function transition(state: EditState, event: GestureEvent, layout: Layout, now: number): Result {
  const { gesture, selection } = state
  const stay: Result = [state, []]
  const moving = gesture.phase === 'dragging' || gesture.phase === 'placing'

  switch (event.type) {
    case 'cancel': return [{ ...state, gesture: IDLE }, moving ? [CANCELLED] : []]
    case 'clearSelection': return selection.size ? [{ ...state, selection: new Set() }, []] : stay
    case 'toggleSelect': {
      if (moving) return stay
      const next = new Set(selection)
      if (!next.delete(event.item)) next.add(event.item)
      return [{ ...state, selection: next }, []]
    }
    case 'sync': {
      const kept = new Set([...selection].filter(id => event.present.has(id)))
      const items = gesture.phase === 'idle' ? [] : 'item' in gesture ? [gesture.item] : gesture.carry
      const lost = items.some(id => !event.present.has(id))
      return [{ gesture: lost ? IDLE : gesture, selection: kept.size === selection.size ? selection : kept }, lost && moving ? [CANCELLED] : []]
    }
  }

  switch (gesture.phase) {
    case 'idle':
      switch (event.type) {
        case 'press': return [{ ...state, gesture: { phase: 'pressed', grid: event.grid, item: event.item, input: event.input, origin: event.point, at: now } }, []]
        case 'contextMenu': return [state, [{ kind: 'menu', item: event.item, at: event.at }]]
        case 'moveTo': return startPlacing(state, event.grid, event.item, 'menu', layout)
        case 'key':
          if (event.key === 'Space' && event.focus) return startPlacing(state, event.focus.grid, event.focus.item, 'keyboard', layout)
          if (event.key === 'Escape' && selection.size) return [{ ...state, selection: new Set() }, []]
          return stay
        default: return stay
      }
    case 'pressed':
      switch (event.type) {
        case 'move': {
          if (Math.hypot(event.point.x - gesture.origin.x, event.point.y - gesture.origin.y) <= SLOP[gesture.input]) return stay
          // Touch and pen moving before the long press is a scroll, not a drag.
          if (gesture.input !== 'mouse') return [{ ...state, gesture: IDLE }, []]
          return startDrag(state, gesture.grid, gesture.item, 'mouse', event.point, layout, now, [{ kind: 'haptic', at: 'pick' }])
        }
        case 'longPress':
          if (gesture.input === 'mouse' || now - gesture.at < LONG_PRESS_MS) return stay
          return [{ ...state, gesture: { phase: 'held', grid: gesture.grid, item: gesture.item, input: gesture.input, origin: gesture.origin } }, [{ kind: 'menu', item: gesture.item, at: gesture.origin }, { kind: 'haptic', at: 'pick' }]]
        case 'release': return [{ ...state, gesture: IDLE }, []]
        case 'contextMenu': return [{ ...state, gesture: IDLE }, [{ kind: 'menu', item: event.item, at: event.at }]]
        default: return stay
      }
    case 'held':
      switch (event.type) {
        case 'move':
          if (Math.hypot(event.point.x - gesture.origin.x, event.point.y - gesture.origin.y) <= SLOP[gesture.input]) return stay
          return startDrag(state, gesture.grid, gesture.item, gesture.input, event.point, layout, now, [{ kind: 'closeMenu' }])
        // Lifting the finger leaves the menu open.
        case 'release': return [{ ...state, gesture: IDLE }, []]
        default: return stay
      }
    case 'dragging':
      switch (event.type) {
        case 'move': {
          const [next, effects] = track(gesture, event.point, layout, now)
          return [{ ...state, gesture: next }, effects]
        }
        case 'dwell': {
          const pending = gesture.pending
          if (!pending || now - pending.since < dwellFor(pending.target)) return stay
          return [{ ...state, gesture: { ...gesture, target: pending.target, pending: null } }, pending.target.kind === 'merge' ? [{ kind: 'haptic', at: 'merge' }] : []]
        }
        case 'release': {
          const [last, effects] = track(gesture, event.point, layout, now)
          // A pending slot is where the pointer is, its dwell only steadies the reflow. A merge needs its
          // full dwell: released early, the websites go beside the one under the pointer.
          const pending = last.pending?.target.kind
          const target = pending === 'slot' ? last.pending!.target : pending === 'merge' ? resolveTarget(layout, event.point, gesture.carry, false) : last.target
          const [after, more] = drop(state, gesture.carry, target, event.folder)
          return [after, [...effects, ...more]]
        }
        case 'key': return event.key === 'Escape' ? [{ ...state, gesture: IDLE }, [CANCELLED]] : stay
        default: return stay
      }
    case 'placing': return stepPlacing(state, gesture, event, layout)
  }
}
