// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GestureEvent, GridId, Group, GroupId, Point, SiteId } from '../../core/gesture/types'
import { GRID, iconCentre, layout, leftOf, rightOf, site } from '../../core/gesture/testLayout'
import type { Shortcut } from '../../core/model'
import { dispatch, flip, placeItem, press as pressTile, shown } from './engine'
import { gestureStore, openFolder, registerGrid, type GridBinding } from './store'

const item = (id: string) => ({ id, name: id.toUpperCase(), url: `https://example.com/${id}`, icon: id, color: '#123456' } as Shortcut)
const desk = (...ids: string[]): Group[] => [{ id: 'desk', name: 'Desk', collapsed: false, items: ids.map(item) }]

let binding: GridBinding, groups: Group[], clock = 0, unregister = () => {}
beforeEach(() => {
  groups = desk('a', 'b', 'c', 'd', 'e')
  binding = {
    root: { current: null }, groups, source: 'all', language: 'en', newFolder: 'New folder',
    shortcut: id => groups.flatMap(group => group.items).find(entry => entry.id === id), groupName: id => id,
    onGroups: vi.fn(update => { groups = update(groups) }), onContextMenu: vi.fn(), onCloseMenu: vi.fn(), onEdit: vi.fn(),
  }
  unregister = registerGrid(GRID, { current: binding })
  gestureStore.setState({ edit: { gesture: { phase: 'idle' }, selection: new Set() }, layout, view: null, pending: [], folder: null, parked: null })
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  // jsdom has no CSS namespace; the menu effect escapes the website id to find its link.
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  // Nor PointerEvent; the engine tells pointer ends from touch ends with it.
  vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId: number; constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0 } })
})
// Unregistered, the grid's pending focus restore finds nothing left to do.
afterEach(() => { unregister(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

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

/** A node at a fixed place on screen; jsdom lays nothing out. */
function placedAt<T extends HTMLElement>(node: T, left: number, top: number, width = 100, height = 120): T {
  node.getBoundingClientRect = () => DOMRect.fromRect({ x: left, y: top, width, height })
  return node
}
const touches = (type: string, down: number[], changed: number[], at: Point = { x: 0, y: 0 }) => Object.assign(new Event(type, { cancelable: true }), {
  touches: down.map(identifier => ({ identifier, clientX: at.x, clientY: at.y })),
  changedTouches: changed.map(identifier => ({ identifier, clientX: at.x, clientY: at.y })),
})
const rect = DOMRect.fromRect({ x: 0, y: 100, width: 100, height: 120 })

describe('pointer input', () => {
  it('a second finger lifting leaves the drag with the first', () => {
    pressTile(GRID, site('a'), 'touch', 1, iconCentre(0, 0), rect, 0)
    run([{ type: 'longPress' }, 450])
    clock = 500
    window.dispatchEvent(touches('touchmove', [0], [0], leftOf(2, 0)))
    expect(gestureStore.getState().edit.gesture.phase).toBe('dragging')
    window.dispatchEvent(touches('touchend', [0], [1]))
    expect(gestureStore.getState().edit.gesture.phase).toBe('dragging')
    window.dispatchEvent(touches('touchend', [], [0]))
    expect(gestureStore.getState().edit.gesture.phase).toBe('idle')
  })

  it('swallows the click a long press leaves, even one delivered before the finger lifts', () => {
    // A fresh press: clears what an earlier test's gesture left behind.
    document.dispatchEvent(new Event('pointerdown'))
    pressTile(GRID, site('a'), 'touch', 1, iconCentre(0, 0), rect, 0)
    run([{ type: 'longPress' }, 450])
    const click = () => document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(click()).toBe(false)
    window.dispatchEvent(touches('touchend', [], [0]))
    expect(click()).toBe(false)
    // That was the one click the gesture owed; the next reaches the page.
    expect(click()).toBe(true)
  })

  it('a touch drag ends when the finger lifts off a node that has left the page', () => {
    const icon = document.body.appendChild(document.createElement('span'))
    pressTile(GRID, site('a'), 'touch', 1, iconCentre(0, 0), rect, 0, icon)
    run([{ type: 'longPress' }, 450])
    clock = 500
    icon.dispatchEvent(touches('touchmove', [0], [0], leftOf(2, 0)))
    expect(gestureStore.getState().edit.gesture.phase).toBe('dragging')
    // Swapped for its fallback mid-drag: the touch still goes to it, but no longer bubbles to the window.
    icon.remove()
    icon.dispatchEvent(touches('touchend', [], [0]))
    expect(gestureStore.getState().edit.gesture.phase).toBe('idle')
  })

  it('a website dropped in the folder dialog slides in from where it was let go', () => {
    const tile = placedAt(Object.assign(document.createElement('div'), { innerHTML: '<a href="#">F</a>' }), 600, 100)
    tile.dataset.sortableId = 'f1'
    const dialog = placedAt(document.createElement('section'), 580, 80, 300, 200)
    Object.assign(dialog, { className: 'mnt-folder-dialog' })
    Object.assign(dialog.dataset, { grid: GRID, folder: 'fold' })
    dialog.append(Object.assign(document.createElement('div'), { className: 'grid' }))
    dialog.firstElementChild!.setAttribute('data-group', 'fold')
    dialog.firstElementChild!.append(tile)
    const root = placedAt(document.createElement('div'), 100, 50, 800, 600)
    const float = placedAt(Object.assign(document.createElement('div'), { className: 'mnt-drag-float' }), 500, 300)
    document.body.append(root, dialog, float)
    binding.root = { current: root }
    pressTile(GRID, 'f1' as SiteId, 'mouse', 1, { x: 650, y: 130 }, tile.getBoundingClientRect(), 0)
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 700, clientY: 150 }))
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 700, clientY: 150 }))
    const transforms: string[] = []
    Object.defineProperty(tile.style, 'transform', { configurable: true, get: () => transforms.at(-1) ?? '', set: value => { transforms.push(value) } })
    flip(GRID, new Map(), false, true)
    expect(transforms.find(Boolean)).toBe('translate(-100px, 200px)')
  })
})

describe('two grids on one page', () => {
  const OTHER = 'other' as GridId
  /** A second grid showing the same websites, with its own root holding a link to each. */
  function second() {
    const root = document.createElement('div')
    root.innerHTML = '<div data-group="desk"><div data-sortable-id="a"><a href="#">A</a></div></div>'
    document.body.append(root)
    return { root, unregister: registerGrid(OTHER, { current: { ...binding, root: { current: root }, onGroups: vi.fn() } }) }
  }

  it('"Move to…" from the second grid’s folder dialog places in that grid once the dialog closes', async () => {
    const first = document.createElement('div')
    first.innerHTML = '<div data-group="desk"><div data-sortable-id="a"><a href="#">A</a></div></div>'
    document.body.append(first)
    binding.root = { current: first }
    const { unregister: drop } = second()
    const dialog = Object.assign(document.createElement('section'), { className: 'mnt-folder-dialog', innerHTML: '<div data-sortable-id="a"><a href="#">A</a></div>' })
    Object.assign(dialog.dataset, { grid: OTHER, folder: 'fold' })
    document.body.append(dialog)
    openFolder(OTHER, 'fold' as GroupId)
    // The dialog leaves the page once its folder closes, as React unmounts it.
    const unsubscribe = gestureStore.subscribe(({ folder }) => { if (!folder) dialog.remove() })
    placeItem(site('a'), dialog.querySelector('a')!)
    await vi.waitFor(() => expect(gestureStore.getState().edit.gesture).toMatchObject({ phase: 'placing', grid: OTHER }))
    unsubscribe(); drop()
  })

  it('a reflow in one grid leaves the layout of a gesture in another alone', () => {
    const { root, unregister: drop } = second()
    placedAt(root, 0, 0, 800, 600)
    run(press('mouse'), move(leftOf(2, 0)))
    expect(gestureStore.getState().edit.gesture.phase).toBe('dragging')
    flip(OTHER, new Map(), true, true)
    expect(gestureStore.getState().layout).toBe(layout)
    drop()
  })
})
