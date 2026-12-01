// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GestureEvent, Group, Point, SiteId } from '../../core/gesture/types'
import { GRID, iconCentre, layout, leftOf, rightOf, site } from '../../core/gesture/testLayout'
import type { Shortcut } from '../../core/model'
import { dispatch, flip, press as pressTile, shown } from './engine'
import { gestureStore, registerGrid, type GridBinding } from './store'

const item = (id: string) => ({ id, name: id.toUpperCase(), url: `https://example.com/${id}`, icon: id, color: '#123456' } as Shortcut)
const desk = (...ids: string[]): Group[] => [{ id: 'desk', name: 'Desk', collapsed: false, items: ids.map(item) }]

let binding: GridBinding, groups: Group[], clock = 0
beforeEach(() => {
  groups = desk('a', 'b', 'c', 'd', 'e')
  binding = {
    root: { current: null }, groups, language: 'en', newFolder: 'New folder',
    shortcut: id => groups.flatMap(group => group.items).find(entry => entry.id === id), groupName: id => id,
    onGroups: vi.fn(update => { groups = update(groups) }), onContextMenu: vi.fn(), onCloseMenu: vi.fn(), onEdit: vi.fn(),
  }
  registerGrid(GRID, { current: binding })
  gestureStore.setState({ edit: { gesture: { phase: 'idle' }, selection: new Set() }, layout, view: null, pending: [], folder: null, parked: null })
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  // jsdom has no CSS namespace; the menu effect escapes the website id to find its link.
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  // Nor PointerEvent; the engine tells pointer ends from touch ends with it.
  vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId: number; constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 } })
})
afterEach(() => { dispatch({ type: 'cancel' }); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const run = (...events: [GestureEvent, number][]) => { for (const [event, at] of events) { clock = at; dispatch(event) } }
const press = (input: 'mouse' | 'touch', point: Point = iconCentre(0, 0)): [GestureEvent, number] => [{ type: 'press', grid: GRID, item: site('a'), input, point }, 0]
const move = (point: Point, at = 10): [GestureEvent, number] => [{ type: 'move', point }, at]
const release = (point: Point, at = 20): [GestureEvent, number] => [{ type: 'release', point, folder: { id: 'new' as never, name: 'New folder' } }, at]

describe('gesture engine effects', () => {
  it('commits a reorder once and shows it before the save lands', () => {
    run(press('mouse'), move(leftOf(1, 0)), move(rightOf(2, 0), 15), release(rightOf(2, 0)))
    expect(binding.onGroups).toHaveBeenCalledTimes(1)
    expect(groups[0].items.map(entry => entry.id)).toEqual(['b', 'c', 'a', 'd', 'e'])
    expect(shown(binding.groups, gestureStore.getState().pending)).toEqual(groups)
  })

  it('leaves no undo step for a drop back in place', () => {
    run(press('mouse'), move({ x: 57, y: 132 }), release(iconCentre(0, 0)))
    expect(binding.onGroups).not.toHaveBeenCalled()
    expect(gestureStore.getState().edit.gesture.phase).toBe('idle')
  })

  it('stays silent when vibration is missing or throws', () => {
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { throw new Error('blocked') } })
    expect(() => run(press('mouse'), move(leftOf(2, 0)))).not.toThrow()
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined })
    expect(() => run(release(leftOf(2, 0)))).not.toThrow()
  })

  it('opens the menu on a touch long press and closes it once the finger drags', () => {
    run(press('touch'), [{ type: 'longPress' }, 450])
    expect(binding.onContextMenu).toHaveBeenCalledWith(expect.objectContaining({ clientX: iconCentre(0, 0).x }), expect.objectContaining({ id: 'a' }))
    expect(gestureStore.getState().view).toMatchObject({ mode: 'held', carry: ['a'] })
    run(move({ x: iconCentre(0, 0).x + 40, y: iconCentre(0, 0).y }, 600))
    expect(binding.onCloseMenu).toHaveBeenCalledTimes(1)
    expect(gestureStore.getState().view).toMatchObject({ mode: 'drag' })
  })
})

