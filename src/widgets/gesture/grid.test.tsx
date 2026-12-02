// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '../../i18n'
import { defaults, type Shortcut } from '../../core/model'
import { migrateV1 } from '../../core/migrate/v1'
import type { ProfileV2 } from '../../core/schema/profile'
import type { GridId, SiteId } from '../../core/gesture/types'
import { ProfileWidgets } from '../ProfileWidgets'
import type { WidgetUpdate } from '../ProductivityWidgets'
import { ShortcutGrid, type Group, type ShortcutGridProps } from '../ShortcutGrid'
import { gestureStore, loadEngine } from './store'

const shortcut = (id: string): Shortcut => ({ id, name: id, url: `https://example.com/${id}`, icon: id[0], color: '#123456' } as Shortcut)
const desk = (...ids: string[]): Group[] => [{ id: 'desk', name: 'Desk', collapsed: false, items: ids.map(shortcut) }]
const props = (groups: Group[], extra: Partial<ShortcutGridProps> = {}): ShortcutGridProps => ({
  groups, shortcuts: groups.flatMap(group => group.items) as Shortcut[], editing: false, t: (key, params) => translate('en', key, params), language: 'en',
  style: 'tile', source: 'all', showGroupTitles: true, maxColumns: 6, showAdd: false, iconColor: 'per-site', openInNewTab: true, liftOnHover: false,
  onGroups: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(), onMove: vi.fn(), onAdd: vi.fn(), onContextMenu: vi.fn(), onCloseMenu: vi.fn(), onGroupContextMenu: vi.fn(), onboarding: false, onOnboardingAction: vi.fn(),
  ...extra,
})

const phase = () => gestureStore.getState().edit.gesture.phase
const order = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>('[data-sortable-id]')].map(node => node.dataset.sortableId)
/** A key no gesture should be holding on to still reaches the page. */
const reachesPage = (key: string) => fireEvent.keyDown(document.body, { key })
const key = (name: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key: name })

/** Space on a website's link: the keyboard pick-up, the one gesture jsdom can drive end to end. */
async function pickUp(scope: HTMLElement, name: string) {
  const link = within(scope).getByRole('link', { name })
  link.focus()
  fireEvent.keyDown(link, { key: ' ' })
  await waitFor(() => expect(phase()).toBe('placing'))
}

beforeEach(async () => {
  // jsdom has no CSS namespace; the engine escapes website ids to find their links.
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  await loadEngine()
})
afterEach(() => {
  cleanup()
  act(() => gestureStore.setState({ edit: { gesture: { phase: 'idle' }, selection: new Set() }, view: null, folder: null, parked: null }))
  vi.unstubAllGlobals()
})

describe('a grid leaving mid-gesture', () => {
  it('a website deleted while carried ends the gesture and frees the keyboard', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    await pickUp(view.container, 'A')
    view.rerender(<ShortcutGrid {...props(desk('B', 'C'))} />)
    expect(phase()).toBe('idle')
    expect(reachesPage('ArrowRight')).toBe(true)
  })

  it('unmounting the grid ends its gesture and frees the keyboard', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    await pickUp(view.container, 'A')
    view.unmount()
    expect(phase()).toBe('idle')
    expect(gestureStore.getState().view).toBeNull()
    expect(reachesPage('ArrowRight')).toBe(true)
  })

  it('switching the grid to edit mode ends its gesture', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    await pickUp(view.container, 'A')
    view.rerender(<ShortcutGrid {...props(desk('A', 'B', 'C'), { editing: true })} />)
    expect(phase()).toBe('idle')
  })

  it('Space does not pick a website up once focus has left it', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    const link = within(view.container).getByRole('link', { name: 'A' })
    link.focus()
    fireEvent.keyDown(link, { key: ' ' })
    within(view.container).getByRole('link', { name: 'B' }).focus()
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(phase()).toBe('idle')
  })
})

describe('edits made faster than they save', () => {
  /** onGroups as the app runs it: queued, applied later in order. */
  function queued() {
    const updates: ((groups: Group[]) => Group[])[] = []
    return { onGroups: vi.fn((update: (groups: Group[]) => Group[]) => { updates.push(update) }), flush: (groups: Group[]) => updates.splice(0).reduce((current, update) => update(current), groups) }
  }

  it('a second edit builds on the first before it has saved', async () => {
    const save = queued(), groups = desk('A', 'B', 'C', 'D')
    const view = render(<ShortcutGrid {...props(groups, { onGroups: save.onGroups })} />)
    await pickUp(view.container, 'A')
    key('ArrowRight'); key(' ')
    expect(order(view.container)).toEqual(['B', 'A', 'C', 'D'])
    // Back where it started: against the saved groups this changes nothing, against what is shown it does.
    await pickUp(view.container, 'A')
    key('ArrowLeft'); key(' ')
    expect(save.onGroups).toHaveBeenCalledTimes(2)
    expect(order(view.container)).toEqual(['A', 'B', 'C', 'D'])
    expect(save.flush(groups)[0].items.map(item => item.id)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('an unsaved edit stays shown over a change from another tab, and gives way once saved', async () => {
    const save = queued(), groups = desk('A', 'B', 'C', 'D')
    const view = render(<ShortcutGrid {...props(groups, { onGroups: save.onGroups })} />)
    await pickUp(view.container, 'A')
    key('ArrowRight'); key(' ')
    const synced = desk('A', 'B', 'C', 'D', 'E')
    view.rerender(<ShortcutGrid {...props(synced, { onGroups: save.onGroups })} />)
    expect(order(view.container)).toEqual(['B', 'A', 'C', 'D', 'E'])
    const saved = save.flush(synced)
    view.rerender(<ShortcutGrid {...props(saved, { onGroups: save.onGroups })} />)
    expect(order(view.container)).toEqual(['B', 'A', 'C', 'D', 'E'])
    expect(gestureStore.getState().pending).toHaveLength(0)
  })
})

describe('two website grids on one page', () => {
  const folders = (): Group[] => [...desk('Alpha'), { id: 'fold', name: 'Fold', collapsed: false, items: [shortcut('Beta'), shortcut('Gamma')] }]
  function twoGrids() {
    const first = props(folders()), second = props(folders())
    const view = render(<><section data-testid="first"><ShortcutGrid {...first} /></section><section data-testid="second"><ShortcutGrid {...second} /></section></>)
    return { first, second, one: view.getByTestId('first'), two: view.getByTestId('second') }
  }

  it('a drag out of one grid\'s folder leaves the other grid\'s folder alone', async () => {
    const { one } = twoGrids()
    fireEvent.click(await within(one).findByRole('button', { name: /Open folder Fold/ }))
    const grid = gestureStore.getState().folder!.grid as GridId
    const { dispatch } = await loadEngine()
    // The open dialog on the left; the pointer lifts Beta in it and leaves it to the right.
    const rect = (left: number) => ({ left, top: 0, right: left + 100, bottom: 100 })
    act(() => gestureStore.setState({ layout: { cells: [{ site: 'Beta' as SiteId, group: 'fold' as never, rect: rect(0), icon: rect(0) }], folders: [], headers: [], targets: [], dialog: { group: 'fold' as never, rect: rect(0) } } }))
    act(() => { dispatch({ type: 'press', grid, item: 'Beta' as SiteId, input: 'mouse', point: { x: 50, y: 50 } }); dispatch({ type: 'move', point: { x: 400, y: 50 } }) })
    expect(phase()).toBe('dragging')
    expect(document.querySelectorAll('.mnt-folder-dialog')).toHaveLength(1)
  })

  it('a right-click opens the menu from the grid clicked, focus returning to its own link', async () => {
    const { first, second, two } = twoGrids()
    const link = within(two).getByRole('link', { name: 'Alpha' })
    fireEvent.contextMenu(link)
    await waitFor(() => expect(second.onContextMenu).toHaveBeenCalled())
    expect(first.onContextMenu).not.toHaveBeenCalled()
    expect(vi.mocked(second.onContextMenu).mock.calls[0][0].focusTarget).toBe(link)
  })
})

describe('selecting websites', () => {
  const selected = () => [...gestureStore.getState().edit.selection]
  const link = (scope: HTMLElement, name: RegExp) => within(scope).getByRole('link', { name })

  it('Shift-, Ctrl- or ⌘-click selects without opening; a selected website says so and the grid counts it', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    expect(fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })).toBe(false)
    await waitFor(() => expect(selected()).toEqual(['A']))
    expect(fireEvent.click(link(view.container, /^C$/), { ctrlKey: true, detail: 1 })).toBe(false)
    expect(fireEvent.click(link(view.container, /^B$/), { metaKey: true, detail: 1 })).toBe(false)
    await waitFor(() => expect(selected()).toEqual(['A', 'C', 'B']))
    expect(link(view.container, /^Selected A$/).closest('[data-sortable-id]')).toHaveAttribute('data-selected')
    expect(view.container.querySelector('.mnt-selection')).toHaveTextContent('3 selected')
    expect(document.getElementById('mnt-gesture-live')).toHaveTextContent('3 selected')
  })

  it('while anything is selected a plain pointer click toggles instead of opening, and with nothing selected it opens', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    expect(fireEvent.click(link(view.container, /^A$/), { detail: 1 })).toBe(true)
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    expect(fireEvent.click(link(view.container, /^B$/), { detail: 1 })).toBe(false)
    await waitFor(() => expect(selected()).toEqual(['A', 'B']))
    expect(fireEvent.click(link(view.container, /A$/), { detail: 1 })).toBe(false)
    await waitFor(() => expect(selected()).toEqual(['B']))
  })

  it('keyboard Enter (detail === 0) on a focused link still opens it while websites are selected', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    const linkB = link(view.container, /^B$/)
    linkB.focus()
    expect(fireEvent.click(linkB, { detail: 0 })).toBe(true)
    expect(selected()).toEqual(['A'])
  })

  it('Escape, Clear or a click on the bare page clears the selection', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    const select = async (name: RegExp) => { fireEvent.click(link(view.container, name), { shiftKey: true, detail: 1 }); await waitFor(() => expect(selected()).not.toEqual([])) }
    await select(/^A$/)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(selected()).toEqual([])
    expect(view.container.querySelector('[data-selected], .mnt-selection')).toBeNull()
    await select(/^B$/)
    fireEvent.click(within(view.container).getByRole('button', { name: 'Clear' }))
    expect(selected()).toEqual([])
    await select(/^C$/)
    fireEvent.click(document.body)
    expect(selected()).toEqual([])
  })

  it('picking up a selected website carries the selection in visual order, as one edit that clears it', async () => {
    const onGroups = vi.fn()
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C', 'D'), { onGroups })} />)
    fireEvent.click(link(view.container, /^D$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['D']))
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['D', 'A']))
    await pickUp(view.container, 'Selected A')
    const gesture = gestureStore.getState().edit.gesture
    expect(gesture.phase === 'placing' && gesture.carry).toEqual(['A', 'D'])
    key('ArrowRight'); key(' ')
    expect(onGroups).toHaveBeenCalledTimes(1)
    expect(order(view.container)).toEqual(['B', 'A', 'D', 'C'])
    expect(selected()).toEqual([])
  })

  it('switching profiles clears selection even when both profiles share website ids', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, media: '', addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    const first = await migrateV1({ ...defaults, language: 'en' }, { id: () => 'profile-a', now: () => '2026-01-01T00:00:00.000Z', add: vi.fn() })
    first.widgets = first.widgets.filter(widget => widget.type === 'bookmarks')
    first.bookmarks.groups[0]!.items = [shortcut('shared-1'), shortcut('shared-2')]
    const second: ProfileV2 = structuredClone(first)
    second.meta.id = 'profile-b'
    const widgetProps = (profile: ProfileV2) => ({
      profile, language: 'en' as const, shortcuts: profile.bookmarks.groups.flatMap(g => g.items), editing: false, onboarding: false,
      onOnboardingAction: vi.fn(), t: (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params),
      onError: vi.fn(), onContextMenu: vi.fn(), onGroups: vi.fn(), onGroupContextMenu: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn(), onMove: vi.fn(),
      onAdd: vi.fn(), onBookmarkContextMenu: vi.fn(), onCloseMenu: vi.fn(), onOpenSettings: vi.fn(), onEnterEditMode: vi.fn(), onWidgetChange: vi.fn() as WidgetUpdate,
    })
    const view = render(<ProfileWidgets {...widgetProps(first)} />)
    fireEvent.click(link(view.container, /^shared-1$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['shared-1']))
    view.rerender(<ProfileWidgets {...widgetProps(second)} />)
    await waitFor(() => expect(selected()).toEqual([]))
  })

  it('unmounting or disabling the last grid holding a selection clears selection and removes listeners', async () => {
    const removeWindow = vi.spyOn(window, 'removeEventListener')
    const removeDoc = vi.spyOn(document, 'removeEventListener')
    const view = render(<ShortcutGrid {...props(desk('A', 'B'))} />)
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    view.unmount()
    expect(selected()).toEqual([])
    expect(removeWindow).toHaveBeenCalledWith('keydown', expect.any(Function))
    expect(removeDoc).toHaveBeenCalledWith('click', expect.any(Function))

    // Also when gestures are disabled by entering edit mode.
    const view2 = render(<ShortcutGrid {...props(desk('A', 'B'))} />)
    fireEvent.click(link(view2.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    view2.rerender(<ShortcutGrid {...props(desk('A', 'B'), { editing: true })} />)
    expect(selected()).toEqual([])
  })

  it('open wide Settings drawer is layered: Escape and clicks inside it leave selection alone; Escape with no layer consumes the key', async () => {
    const view = render(<>
      <ShortcutGrid {...props(desk('A', 'B'))} />
      <aside className="drawer sd" role="complementary"><div data-testid="drawer-empty" /></aside>
    </>)
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    const escWithDrawer = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(escWithDrawer)
    expect(selected()).toEqual(['A'])
    expect(escWithDrawer.defaultPrevented).toBe(false)
    fireEvent.pointerDown(view.getByTestId('drawer-empty'))
    fireEvent.click(view.getByTestId('drawer-empty'))
    expect(selected()).toEqual(['A'])

    // Once the drawer is collapsed, Escape clears selection and prevents other handlers from acting.
    view.container.querySelector('.drawer.sd')!.classList.add('is-collapsed')
    const escNoLayer = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(escNoLayer)
    expect(selected()).toEqual([])
    expect(escNoLayer.defaultPrevented).toBe(true)
  })

  it('Clear moves focus to the first previously-selected tile link, or to the grid when none is visible', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    fireEvent.click(link(view.container, /^C$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['C']))
    fireEvent.click(link(view.container, /^B$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['C', 'B']))
    const clear = within(view.container).getByRole('button', { name: 'Clear' })
    clear.focus()
    fireEvent.click(clear)
    expect(selected()).toEqual([])
    expect(document.activeElement).toBe(link(view.container, /^B$/))

    // Fallback: when the selected item is inside a collapsed group (no tile link mounted), focus moves to the grid.
    const collapsedGroups: Group[] = [{ id: 'desk', name: 'Desk', collapsed: true, items: [shortcut('A')] }]
    view.rerender(<ShortcutGrid {...props(collapsedGroups)} />)
    const { dispatch } = await loadEngine()
    act(() => dispatch({ type: 'toggleSelect', item: 'A' as SiteId }))
    const clearFallback = within(view.container).getByRole('button', { name: 'Clear' })
    clearFallback.focus()
    fireEvent.click(clearFallback)
    expect(selected()).toEqual([])
    expect(document.activeElement).toBe(view.container.querySelector('.bookmarks'))
  })

  it('cancelling a keyboard pick-up with pointerdown suppresses the following click', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B', 'C'))} />)
    await pickUp(view.container, 'A')
    const linkB = link(view.container, /^B$/)
    fireEvent.pointerDown(linkB)
    expect(phase()).toBe('idle')
    // Without suppressClick, a plain click on an unselected link would not be defaultPrevented.
    expect(fireEvent.click(linkB, { detail: 1 })).toBe(false)

    // With a selection active, cancelling via pointerdown must not toggle the clicked tile.
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    await pickUp(view.container, 'Selected A')
    fireEvent.pointerDown(linkB)
    expect(phase()).toBe('idle')
    expect(fireEvent.click(linkB, { detail: 1 })).toBe(false)
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(selected()).toEqual(['A'])
  })

  it('only the widget whose visible groups hold a selected website shows the SelectionBar', async () => {
    const groups: Group[] = [
      { id: 'desk', name: 'Desk', collapsed: false, items: [shortcut('A')] },
      { id: 'work', name: 'Work', collapsed: false, items: [shortcut('W1')] },
    ]
    const view = render(<>
      <section data-testid="desk-grid"><ShortcutGrid {...props(groups, { source: 'desk' })} /></section>
      <section data-testid="work-grid"><ShortcutGrid {...props(groups, { source: 'work' })} /></section>
    </>)
    fireEvent.click(link(view.getByTestId('desk-grid'), /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    expect(view.getByTestId('desk-grid').querySelector('.mnt-selection')).not.toBeNull()
    expect(view.getByTestId('work-grid').querySelector('.mnt-selection')).toBeNull()
  })

  it('SelectionBar exposes role="group" with the count as aria-label in English and zh-CN', async () => {
    const view = render(<ShortcutGrid {...props(desk('A', 'B'))} />)
    fireEvent.click(link(view.container, /^A$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A']))
    fireEvent.click(link(view.container, /^B$/), { shiftKey: true, detail: 1 })
    await waitFor(() => expect(selected()).toEqual(['A', 'B']))
    const enGroup = within(view.container).getByRole('group', { name: '2 selected' })
    expect(within(enGroup).getByRole('button', { name: 'Clear' })).toBeInTheDocument()

    view.rerender(<ShortcutGrid {...props(desk('A', 'B'), { language: 'zh-CN', t: (k, p) => translate('zh-CN', k, p) })} />)
    const zhGroup = within(view.container).getByRole('group', { name: '已选择 2 个' })
    expect(within(zhGroup).getByRole('button', { name: '清除' })).toBeInTheDocument()
  })
})
