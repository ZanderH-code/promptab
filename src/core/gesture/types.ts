import type { ProfileV2 } from '../schema/profile'

export type SiteId = string & { readonly __brand: 'SiteId' }
export type GroupId = string & { readonly __brand: 'GroupId' }
export type GridId = string & { readonly __brand: 'GridId' }

export type Group = ProfileV2['bookmarks']['groups'][number]
export type Point = { readonly x: number; readonly y: number }
/** Viewport coordinates; a DOMRect fits. */
export type Rect = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export type PointerInput = 'mouse' | 'touch' | 'pen'
export type Input = PointerInput | 'keyboard'
/** Inputs that open the menu on a long press and lift only after it. */
export type HoldInput = Exclude<PointerInput, 'mouse'>

/** Insertion point: before a website in a group, or at the end when `before` is null. */
export type Slot = { readonly group: GroupId; readonly before: SiteId | null }

export type Target =
  | { readonly kind: 'slot'; readonly slot: Slot }
  | { readonly kind: 'merge'; readonly onto: SiteId }
  | { readonly kind: 'into'; readonly group: GroupId }
  | { readonly kind: 'remove' }
  | { readonly kind: 'edit' }
  | { readonly kind: 'none' }

/** Website ids in visual order; never empty. */
export type Carry = readonly [SiteId, ...SiteId[]]

export type Gesture =
  | { readonly phase: 'idle' }
  | { readonly phase: 'pressed'; readonly grid: GridId; readonly item: SiteId; readonly input: PointerInput; readonly origin: Point; readonly at: number }
  | { readonly phase: 'held'; readonly grid: GridId; readonly item: SiteId; readonly input: HoldInput; readonly origin: Point }
  | {
      readonly phase: 'dragging'; readonly grid: GridId; readonly carry: Carry; readonly input: PointerInput; readonly pointer: Point
      /** What the grid shows; a release commits this. A pending target becomes it after its dwell. */
      readonly target: Target; readonly pending: { readonly target: Target; readonly since: number } | null
    }
  | { readonly phase: 'placing'; readonly grid: GridId; readonly carry: Carry; readonly via: 'keyboard' | 'menu'; readonly cursor: number }

export type EditState = { readonly gesture: Gesture; readonly selection: ReadonlySet<SiteId> }

export type NewFolder = { readonly id: GroupId; readonly name: string }

export type Edit =
  | { readonly kind: 'move'; readonly ids: readonly SiteId[]; readonly to: Slot }
  | { readonly kind: 'merge'; readonly ids: readonly SiteId[]; readonly onto: SiteId; readonly folder: NewFolder }
  | { readonly kind: 'into'; readonly ids: readonly SiteId[]; readonly group: GroupId }
  | { readonly kind: 'remove'; readonly ids: readonly SiteId[] }

/** Screen reader messages; the adapter renders them with the existing en / zh-CN strings. */
export type Announcement =
  | { readonly key: 'pickedUp'; readonly item: SiteId }
  | { readonly key: 'over'; readonly target: Target }
  | { readonly key: 'dropped'; readonly item: SiteId }
  | { readonly key: 'cancelled' }

export type Effect =
  | { readonly kind: 'commit'; readonly edit: Edit }
  | { readonly kind: 'menu'; readonly item: SiteId; readonly at: Point }
  | { readonly kind: 'closeMenu' }
  /** The pointer left the open folder dialog: close it so the grid behind becomes the drop area. */
  | { readonly kind: 'closeFolder' }
  | { readonly kind: 'editor'; readonly item: SiteId }
  | { readonly kind: 'haptic'; readonly at: 'pick' | 'merge' | 'drop' }
  | { readonly kind: 'announce'; readonly message: Announcement }

/** Measured by the renderer when a drag starts and after every reflow. Each list is in visual order. */
export type Layout = {
  readonly cells: readonly { readonly site: SiteId; readonly group: GroupId; readonly rect: Rect; readonly icon: Rect }[]
  readonly folders: readonly { readonly group: GroupId; readonly rect: Rect }[]
  readonly headers: readonly { readonly group: GroupId; readonly rect: Rect }[]
  readonly targets: readonly { readonly kind: 'remove' | 'edit'; readonly rect: Rect }[]
  /** The open folder dialog: while it is open only its group's websites are targets. */
  readonly dialog: { readonly group: GroupId; readonly rect: Rect } | null
}

export type Key = 'Space' | 'Enter' | 'Tab' | 'Escape' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

export type GestureEvent =
  | { readonly type: 'press'; readonly grid: GridId; readonly item: SiteId; readonly input: PointerInput; readonly point: Point }
  | { readonly type: 'move'; readonly point: Point }
  /** A merge drop needs a fresh folder id and name; the adapter supplies them so `step` stays pure. */
  | { readonly type: 'release'; readonly point: Point; readonly folder: NewFolder }
  | { readonly type: 'longPress' }
  | { readonly type: 'dwell' }
  | { readonly type: 'cancel' }
  | { readonly type: 'contextMenu'; readonly grid: GridId; readonly item: SiteId; readonly at: Point }
  | { readonly type: 'moveTo'; readonly grid: GridId; readonly item: SiteId }
  /** A tap on one of `placeableTargets` while placing. */
  | { readonly type: 'place'; readonly index: number }
  | { readonly type: 'key'; readonly key: Key; readonly focus?: { readonly grid: GridId; readonly item: SiteId } }
  | { readonly type: 'toggleSelect'; readonly item: SiteId }
  | { readonly type: 'clearSelection' }
  /** The websites that exist now, after a delete, undo, import or sync. */
  | { readonly type: 'sync'; readonly present: ReadonlySet<SiteId> }
