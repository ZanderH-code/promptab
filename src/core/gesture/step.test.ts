import { describe, expect, it } from 'vitest'
import { DWELL_MS, LONG_PRESS_MS, initialEditState, step } from './step'
import type { EditState, Effect, GestureEvent, GroupId, Layout, Point, PointerInput } from './types'
import { DESK, EDIT, FOLD, FOLDER, GRID, PAGE, REMOVE, dialogLayout, iconCentre, layout, leftOf, site } from './testLayout'

const NEW = { id: 'new' as GroupId, name: 'New folder' }
const A = iconCentre(0, 0)
type Timed = [GestureEvent, number]

/** Feeds events in order and returns the last state and every effect. */
function run(events: Timed[], from: EditState = initialEditState, on: Layout = layout) {
  let state = from
  const effects: Effect[] = []
  for (const [event, now] of events) {
    const [next, emitted] = step(state, event, on, now)
    state = next
    effects.push(...emitted)
  }
  return { state, effects, phase: state.gesture.phase, commits: effects.flatMap(effect => effect.kind === 'commit' ? [effect.edit] : []) }
}

const press = (input: PointerInput = 'mouse', item = 'a', point: Point = A): Timed => [{ type: 'press', grid: GRID, item: site(item), input, point }, 0]
const move = (point: Point, now = 10): Timed => [{ type: 'move', point }, now]
const release = (point: Point, now = 10): Timed => [{ type: 'release', point, folder: NEW }, now]
const key = (name: Extract<GestureEvent, { type: 'key' }>['key'], focus?: string): Timed => [{ type: 'key', key: name, focus: focus ? { grid: GRID, item: site(focus) } : undefined }, 0]
const by = (dx: number, from: Point = A): Point => ({ x: from.x + dx, y: from.y })
const selected = (...ids: string[]): EditState => ({ ...initialEditState, selection: new Set(ids.map(site)) })
/** A mouse drag of `a` already past the slop. */
const lift = (item = 'a', point: Point = A): Timed[] => [press('mouse', item, point), move(by(7, point), 5)]

describe('pointer: press, long press and slop', () => {
  const cases: [string, Timed[], string, Effect['kind'][]][] = [
    ['a press waits', [press()], 'pressed', []],
    ['a mouse within 6px stays pressed', [press(), move(by(6))], 'pressed', []],
    ['a mouse past 6px lifts', [press(), move(by(7))], 'dragging', ['haptic', 'announce']],
    ['touch within 10px stays pressed', [press('touch'), move(by(10))], 'pressed', []],
    ['touch past 10px before the long press is a scroll', [press('touch'), move(by(11))], 'idle', []],
    ['an early long-press timer is ignored', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS - 1]], 'pressed', []],
    ['a touch long press opens the menu', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS]], 'held', ['menu', 'haptic']],
    ['a pen long press opens the menu', [press('pen'), [{ type: 'longPress' }, LONG_PRESS_MS]], 'held', ['menu', 'haptic']],
    ['a mouse long press does nothing', [press(), [{ type: 'longPress' }, LONG_PRESS_MS]], 'pressed', []],
    ['held within 10px stays held', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS], move(by(10), 500)], 'held', ['menu', 'haptic']],
    ['held past 10px closes the menu and lifts', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS], move(by(11), 500)], 'dragging', ['menu', 'haptic', 'closeMenu', 'announce']],
    ['lifting a held finger leaves the menu open', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS], release(A, 600)], 'idle', ['menu', 'haptic']],
    ['a press and release is a plain click', [press(), release(A)], 'idle', []],
    ['a right click opens the menu', [press(), [{ type: 'contextMenu', grid: GRID, item: site('a'), at: A }, 1]], 'idle', ['menu']],
    ['a context menu from idle opens the menu', [[{ type: 'contextMenu', grid: GRID, item: site('a'), at: A }, 0]], 'idle', ['menu']],
  ]
  it.each(cases)('%s', (_name, events, phase, kinds) => {
    const result = run(events)
    expect(result.phase).toBe(phase)
    expect(result.effects.map(effect => effect.kind)).toEqual(kinds)
  })

  it('opens the long-press menu where the finger went down', () => {
    expect(run([press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS]]).effects[0]).toEqual({ kind: 'menu', item: site('a'), at: A })
  })
})

describe('pointer: dragging', () => {
  it('shows a reorder slot only after its dwell', () => {
    const start = run([...lift(), move(leftOf(2, 0), 100)])
    const early = run([[{ type: 'dwell' }, 100 + DWELL_MS.slot - 1]], start.state)
    expect(early.state.gesture).toMatchObject({ target: { kind: 'none' } })
    const due = run([[{ type: 'dwell' }, 100 + DWELL_MS.slot]], start.state)
    expect(due.state.gesture).toMatchObject({ target: { kind: 'slot', slot: { group: DESK, before: 'd' } }, pending: null })
  })

  it('commits a release on a pending slot, since the pointer is already there', () => {
    const { commits, phase } = run([...lift(), release(leftOf(2, 0), 20)])
    expect(phase).toBe('idle')
    expect(commits).toEqual([{ kind: 'move', ids: ['a'], to: { group: DESK, before: 'd' } }])
  })

  it('merges after a 300ms rest on an icon centre', () => {
    const { commits, effects } = run([...lift(), move(iconCentre(1, 0), 100), [{ type: 'dwell' }, 100 + DWELL_MS.merge], release(iconCentre(1, 0), 450)])
    expect(effects).toContainEqual({ kind: 'haptic', at: 'merge' })
    expect(commits).toEqual([{ kind: 'merge', ids: ['a'], onto: 'b', folder: NEW }])
  })

  it('drops beside the website when released before the merge dwell', () => {
    const { commits } = run([...lift(), move(iconCentre(3, 0), 100), release(iconCentre(3, 0), 120)])
    expect(commits).toEqual([{ kind: 'move', ids: ['a'], to: { group: DESK, before: 'e' } }])
  })

  const drops: [string, Point, Effect[]][] = [
    ['remove', REMOVE, [{ kind: 'announce', message: { key: 'over', target: { kind: 'remove' } } }, { kind: 'commit', edit: { kind: 'remove', ids: [site('a')] } }, { kind: 'haptic', at: 'drop' }, { kind: 'announce', message: { key: 'dropped', item: site('a') } }]],
    ['a folder', FOLDER, [{ kind: 'commit', edit: { kind: 'into', ids: [site('a')], group: FOLD } }, { kind: 'haptic', at: 'drop' }, { kind: 'announce', message: { key: 'dropped', item: site('a') } }]],
    ['edit', EDIT, [{ kind: 'announce', message: { key: 'over', target: { kind: 'edit' } } }, { kind: 'editor', item: site('a') }]],
    ['the empty page', PAGE, [{ kind: 'announce', message: { key: 'cancelled' } }]],
  ]
  it.each(drops)('a release on %s acts at once, with no dwell', (_name, point, effects) => {
    const result = run([...lift(), release(point, 20)])
    expect(result.phase).toBe('idle')
    expect(result.effects.slice(2)).toEqual(effects)
  })

  it('announces reaching a drop target once, not on every move over it', () => {
    const { effects } = run([...lift(), move(REMOVE, 20), move(by(5, REMOVE), 30), move(EDIT, 40)])
    expect(effects.filter(effect => effect.kind === 'announce').slice(1)).toEqual([
      { kind: 'announce', message: { key: 'over', target: { kind: 'remove' } } },
      { kind: 'announce', message: { key: 'over', target: { kind: 'edit' } } },
    ])
  })

  it('Escape cancels a drag without committing', () => {
    const result = run([...lift(), move(leftOf(2, 0), 100), key('Escape')])
    expect(result.phase).toBe('idle')
    expect(result.commits).toEqual([])
    expect(result.effects.at(-1)).toEqual({ kind: 'announce', message: { key: 'cancelled' } })
  })

  it('closes the folder dialog when the pointer leaves it', () => {
    const inDialog = { x: 650, y: 132 }
    const result = run([...lift('f1', inDialog), move({ x: 100, y: 500 }, 20)], initialEditState, dialogLayout)
    expect(result.effects).toContainEqual({ kind: 'closeFolder' })
    expect(result.phase).toBe('dragging')
  })

  it('closes the folder dialog when a drop target over it is reached', () => {
    const inDialog = { x: 650, y: 132 }
    const overlapping = { ...dialogLayout, dialog: { ...dialogLayout.dialog!, rect: { left: 0, top: 0, right: 820, bottom: 240 } } }
    const result = run([...lift('f1', inDialog), move(REMOVE, 20)], initialEditState, overlapping)
    expect(result.effects).toContainEqual({ kind: 'closeFolder' })
  })
})

describe('selection', () => {
  it('toggles and clears', () => {
    const toggled = run([[{ type: 'toggleSelect', item: site('c') }, 0], [{ type: 'toggleSelect', item: site('a') }, 0], [{ type: 'toggleSelect', item: site('c') }, 0]])
    expect([...toggled.state.selection]).toEqual(['a'])
    expect(run([[{ type: 'clearSelection' }, 0]], toggled.state).state.selection.size).toBe(0)
    expect(run([key('Escape')], toggled.state).state.selection.size).toBe(0)
  })

  it('dragging a selected website carries the whole selection in visual order, and the commit clears it', () => {
    const result = run([...lift('c', iconCentre(2, 0)), release(REMOVE, 20)], selected('d', 'a', 'c'))
    expect(result.commits).toEqual([{ kind: 'remove', ids: ['a', 'c', 'd'] }])
    expect(result.state.selection.size).toBe(0)
  })

  it('dragging an unselected website carries only it', () => {
    expect(run([...lift('b', iconCentre(1, 0)), release(REMOVE, 20)], selected('a')).commits).toEqual([{ kind: 'remove', ids: ['b'] }])
  })

  it('a cancelled drag keeps the selection', () => {
    expect(run([...lift(), release(PAGE, 20)], selected('a', 'b')).state.selection.size).toBe(2)
  })

  it('forgets websites that no longer exist, and drops a drag whose websites are gone', () => {
    const dragging = run(lift(), selected('a', 'b')).state
    const result = run([[{ type: 'sync', present: new Set([site('b')]) }, 30]], dragging)
    expect([...result.state.selection]).toEqual(['b'])
    expect(result.phase).toBe('idle')
    expect(result.commits).toEqual([])
  })
})

describe('keyboard and menu placing', () => {
  it('Space picks up into placing on the current slot', () => {
    const result = run([key('Space', 'b')])
    expect(result.state.gesture).toEqual({ phase: 'placing', grid: GRID, carry: ['b'], via: 'keyboard', cursor: 1 })
    expect(result.effects).toEqual([{ kind: 'announce', message: { key: 'pickedUp', item: 'b' } }])
  })

  it('Space with nothing focused does nothing', () => {
    expect(run([key('Space')]).phase).toBe('idle')
  })

  it('arrows move the cursor and announce, clamped at the ends', () => {
    const right = run([key('Space', 'b'), key('ArrowRight')])
    expect(right.state.gesture).toMatchObject({ cursor: 2 })
    expect(right.effects.at(-1)).toEqual({ kind: 'announce', message: { key: 'over', target: { kind: 'slot', slot: { group: DESK, before: 'd' } } } })
    expect(run([key('Space', 'b'), key('ArrowLeft'), key('ArrowLeft'), key('ArrowLeft')]).state.gesture).toMatchObject({ cursor: 0 })
  })

  it('up and down jump to the nearest target in the next row', () => {
    const down = run([key('Space', 'b'), key('ArrowDown')])
    expect(down.effects.at(-1)).toMatchObject({ message: { target: { kind: 'into', group: FOLD } } })
    const up = run([key('ArrowUp')], down.state)
    expect(up.effects.at(-1)).toMatchObject({ message: { target: { kind: 'slot', slot: { before: 'c' } } } })
  })

  it.each(['Space', 'Enter', 'Tab'] as const)('%s commits the target under the cursor and clears the selection', name => {
    const result = run([key('Space', 'b'), key('ArrowLeft'), key(name)], selected('b'))
    expect(result.commits).toEqual([{ kind: 'move', ids: ['b'], to: { group: DESK, before: 'a' } }])
    expect(result.phase).toBe('idle')
    expect(result.state.selection.size).toBe(0)
  })

  it('Escape cancels placing', () => {
    const result = run([key('Space', 'b'), key('ArrowRight'), key('Escape')])
    expect(result.phase).toBe('idle')
    expect(result.commits).toEqual([])
  })

  it('"Move to…" enters placing from the menu, and a tap on a target places there', () => {
    const placing = run([[{ type: 'moveTo', grid: GRID, item: site('a') }, 0]])
    expect(placing.state.gesture).toMatchObject({ phase: 'placing', via: 'menu', carry: ['a'] })
    const placed = run([[{ type: 'place', index: 5 }, 0]], placing.state)
    expect(placed.commits).toEqual([{ kind: 'into', ids: ['a'], group: FOLD }])
  })

  it('keeps the cursor on a real target when the layout shrinks', () => {
    const placing = run([key('Space', 'b'), key('ArrowRight'), key('ArrowRight'), key('ArrowRight')]).state
    const small: Layout = { ...layout, cells: layout.cells.slice(0, 2), folders: [], headers: [] }
    const result = run([move(A)], placing, small)
    expect(result.state.gesture).toMatchObject({ cursor: 1 })
  })

  it('pointer events do not disturb placing', () => {
    const placing = run([key('Space', 'b')]).state
    expect(run([press(), move(by(50)), release(REMOVE)], placing).state).toEqual(placing)
  })
})

describe('cancel', () => {
  it.each([
    ['pressed', [press()]],
    ['held', [press('touch'), [{ type: 'longPress' }, LONG_PRESS_MS] as Timed]],
    ['dragging', lift()],
    ['placing', [key('Space', 'b')]],
  ] as [string, Timed[]][])('returns %s to idle without a commit', (_phase, events) => {
    const result = run([...events, [{ type: 'cancel' }, 900]])
    expect(result.phase).toBe('idle')
    expect(result.commits).toEqual([])
  })
})
