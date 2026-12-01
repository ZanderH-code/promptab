import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { placeableTargets, placeables } from './resolveTarget'
import { SLOP, initialEditState, step } from './step'
import type { EditState, Effect, GestureEvent, GroupId, Key, Layout, Point } from './types'
import { DESK, GRID, cellAt, dialogLayout, iconCentre, layout, site } from './testLayout'

const SITES = ['a', 'b', 'c', 'd', 'e', 'f1', 'f2', 'gone'].map(site)
const ORIGINS: Point[] = [iconCentre(0, 0), iconCentre(2, 0), { x: 650, y: 132 }]
const LAYOUTS: Layout[] = [layout, dialogLayout, { ...layout, cells: layout.cells.slice(0, 2), folders: [], headers: [] }, { cells: [], folders: [], headers: [], targets: [], dialog: null }]
const KEYS: Key[] = ['Space', 'Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

const siteArb = fc.constantFrom(...SITES)
// Points cluster around the press origins so the slop boundary is exercised, with some anywhere.
const pointArb = fc.oneof(
  fc.tuple(fc.constantFrom(...ORIGINS), fc.integer({ min: -14, max: 14 }), fc.integer({ min: -14, max: 14 })).map(([o, dx, dy]) => ({ x: o.x + dx, y: o.y + dy })),
  fc.record({ x: fc.integer({ min: -50, max: 950 }), y: fc.integer({ min: -50, max: 950 }) }),
)
const often = <T,>(arbitrary: fc.Arbitrary<T>) => ({ arbitrary, weight: 6 })
// Presses, moves and long presses are weighted up so most runs reach held and dragging.
const eventArb: fc.Arbitrary<GestureEvent> = fc.oneof(
  often(fc.record({ type: fc.constant('press' as const), grid: fc.constant(GRID), item: siteArb, input: fc.constantFrom('mouse' as const, 'touch' as const, 'pen' as const), point: fc.constantFrom(...ORIGINS) })),
  { arbitrary: fc.record({ type: fc.constant('move' as const), point: pointArb }), weight: 20 },
  fc.record({ type: fc.constant('release' as const), point: pointArb, folder: fc.constant({ id: 'new' as GroupId, name: 'New' }) }),
  often(fc.constant({ type: 'longPress' as const })),
  often(fc.constant({ type: 'dwell' as const })),
  fc.constant({ type: 'cancel' as const }),
  fc.record({ type: fc.constant('contextMenu' as const), grid: fc.constant(GRID), item: siteArb, at: pointArb }),
  fc.record({ type: fc.constant('moveTo' as const), grid: fc.constant(GRID), item: siteArb }),
  fc.record({ type: fc.constant('place' as const), index: fc.integer({ min: -1, max: 8 }) }),
  fc.record({ type: fc.constant('key' as const), key: fc.constantFrom(...KEYS), focus: fc.option(fc.record({ grid: fc.constant(GRID), item: siteArb }), { nil: undefined }) }),
  fc.record({ type: fc.constant('toggleSelect' as const), item: siteArb }),
  fc.constant({ type: 'clearSelection' as const }),
  fc.record({ type: fc.constant('sync' as const), present: fc.subarray(SITES).map(list => new Set(list)) }),
)
/** An event, the layout measured for it, and the milliseconds since the previous one. */
const runArb = fc.array(fc.tuple(eventArb, fc.constantFrom(...LAYOUTS), fc.oneof(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 120, max: 600 }))), { maxLength: 40 })

/** Every transition along a run of random events. */
function transitions(run: [GestureEvent, Layout, number][]) {
  let state: EditState = initialEditState, now = 0
  const out: { before: EditState; event: GestureEvent; on: Layout; after: EditState; effects: Effect[] }[] = []
  for (const [event, on, dt] of run) {
    now += dt
    const [after, effects] = step(state, event, on, now)
    out.push({ before: state, event, on, after, effects })
    state = after
  }
  return out
}

const OPTIONS = { numRuns: 400 }

describe('gesture invariants', () => {
  it('the selection only gains a website by toggling it, and a sync leaves only websites that exist', () => {
    fc.assert(fc.property(runArb, run => {
      for (const { before, event, after } of transitions(run)) {
        for (const id of after.selection) expect(before.selection.has(id) || (event.type === 'toggleSelect' && event.item === id)).toBe(true)
        if (event.type === 'sync') for (const id of after.selection) expect(event.present.has(id)).toBe(true)
      }
    }), OPTIONS)
  })

  it('cancel from any phase returns to idle and never commits', () => {
    fc.assert(fc.property(runArb, fc.constantFrom(...LAYOUTS), (run, on) => {
      for (const { after } of transitions(run)) {
        const [state, effects] = step(after, { type: 'cancel' }, on, 1e6)
        expect(state.gesture.phase).toBe('idle')
        expect(effects.some(effect => effect.kind === 'commit')).toBe(false)
      }
    }), OPTIONS)
  })

  it('the placing cursor is always within placeableTargets', () => {
    fc.assert(fc.property(runArb, run => {
      for (const { after, on } of transitions(run)) {
        const gesture = after.gesture
        if (gesture.phase !== 'placing') continue
        expect(gesture.cursor).toBeGreaterThanOrEqual(0)
        expect(gesture.cursor).toBeLessThan(placeableTargets(on, gesture.carry).length)
      }
    }), OPTIONS)
  })

  it('a drag never starts until touch has moved past 10px or a mouse past 6px', () => {
    fc.assert(fc.property(runArb, run => {
      for (const { before, event, after } of transitions(run)) {
        const from = before.gesture
        if (after.gesture.phase !== 'dragging' || (from.phase !== 'pressed' && from.phase !== 'held')) continue
        expect(event.type).toBe('move')
        const point = (event as Extract<GestureEvent, { type: 'move' }>).point
        expect(Math.hypot(point.x - from.origin.x, point.y - from.origin.y)).toBeGreaterThan(SLOP[from.input])
      }
    }), OPTIONS)
  })

  it('touch only lifts after a long press', () => {
    fc.assert(fc.property(runArb, run => {
      for (const { before, after } of transitions(run)) {
        if (after.gesture.phase === 'dragging' && before.gesture.phase === 'pressed') expect(before.gesture.input).toBe('mouse')
      }
    }), OPTIONS)
  })

  it('up and down always change row, however a row\'s cells are off by a subpixel', () => {
    // Three rows of four, every cell nudged up or down by under a pixel, as a scaled page measures them.
    const jitter = fc.array(fc.double({ min: -0.9, max: 0.9, noNaN: true }), { minLength: 12, maxLength: 12 })
    fc.assert(fc.property(jitter, fc.integer({ min: 0, max: 11 }), fc.constantFrom('ArrowUp' as const, 'ArrowDown' as const), (offsets, start, key) => {
      const cells = offsets.map((dy, index) => {
        const cell = cellAt(`s${index}`, DESK, index % 4, Math.floor(index / 4))
        return { ...cell, rect: { ...cell.rect, top: cell.rect.top + dy, bottom: cell.rect.bottom + dy } }
      })
      const on: Layout = { cells, folders: [], headers: [], targets: [], dialog: null }
      let [state] = step(initialEditState, { type: 'key', key: 'Space', focus: { grid: GRID, item: site(`s${start}`) } }, on, 0)
      const from = state.gesture.phase === 'placing' ? state.gesture.cursor : -1
      ;[state] = step(state, { type: 'key', key }, on, 0)
      const to = state.gesture.phase === 'placing' ? state.gesture.cursor : -1
      const list = placeables(on, [site(`s${start}`)])
      const rowOf = (index: number) => Math.round((list[index].anchor.y - 160) / 140) + 0
      if (to !== from) expect(rowOf(to)).toBe(rowOf(from) + (key === 'ArrowDown' ? 1 : -1))
      else expect(rowOf(from)).toBe(key === 'ArrowDown' ? 2 : 0)
    }), OPTIONS)
  })
})
