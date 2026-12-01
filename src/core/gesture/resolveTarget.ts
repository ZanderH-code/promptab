import type { GroupId, Layout, Point, Rect, SiteId, Target } from './types'

/** A pointer within this fraction of the icon width from its centre means "merge into a folder". */
export const MERGE_RADIUS = 0.42

type Cell = Layout['cells'][number]

export const inside = (rect: Rect, point: Point) => point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
const centre = (rect: Rect): Point => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function sameTarget(a: Target, b: Target): boolean {
  switch (a.kind) {
    case 'slot': return b.kind === 'slot' && a.slot.group === b.slot.group && a.slot.before === b.slot.before
    case 'merge': return b.kind === 'merge' && a.onto === b.onto
    case 'into': return b.kind === 'into' && a.group === b.group
    default: return a.kind === b.kind
  }
}

/**
 * The slot `cell` gives up. In the group the carried websites sit in, the hovered website takes their
 * place and moves toward the gap, as on a phone home screen: after it when they come from before it,
 * before it otherwise. In another group the pointer's side decides: the left half and the centre are
 * before it, the right half after it. Carried websites are never a `before`.
 */
function slotBeside(cells: readonly Cell[], cell: Cell, point: Point, carry: readonly SiteId[]): Target {
  const group = cells.filter(candidate => candidate.group === cell.group)
  const index = group.indexOf(cell)
  const carried = group.findIndex(candidate => carry.includes(candidate.site))
  const after = carried < 0 ? point.x > centre(cell.rect).x : carried < index
  const from = index + (after ? 1 : 0)
  const before = group.slice(from).find(candidate => !carry.includes(candidate.site))
  return { kind: 'slot', slot: { group: cell.group, before: before?.site ?? null } }
}

function nearest(cells: readonly Cell[], point: Point): Cell | undefined {
  let best: Cell | undefined
  for (const cell of cells) if (!best || distance(centre(cell.rect), point) < distance(centre(best.rect), point)) best = cell
  return best
}

function bounds(rects: readonly Rect[]): Rect {
  return {
    left: Math.min(...rects.map(rect => rect.left)), top: Math.min(...rects.map(rect => rect.top)),
    right: Math.max(...rects.map(rect => rect.right)), bottom: Math.max(...rects.map(rect => rect.bottom)),
  }
}

/**
 * Pure geometry. Drop targets on top win, then the open folder dialog (only its websites count, the
 * nearest one wins), then folder tiles and group headers, then a website's centre (merge) or side
 * (slot). A gap inside a group's grid picks the nearest website; anywhere else is `none`, a cancel.
 * With `merge` off a website's centre is a slot like the rest of it.
 */
export function resolveTarget(layout: Layout, point: Point, carry: readonly SiteId[], merge = true): Target {
  const dropTarget = layout.targets.find(target => inside(target.rect, point) && (target.kind === 'remove' || carry.length === 1))
  if (dropTarget) return { kind: dropTarget.kind }
  if (layout.dialog) {
    if (!inside(layout.dialog.rect, point)) return { kind: 'none' }
    const group = layout.dialog.group
    const cells = layout.cells.filter(cell => cell.group === group)
    const cell = nearest(cells, point)
    return cell ? slotBeside(cells, cell, point, carry) : { kind: 'slot', slot: { group, before: null } }
  }
  const folder = layout.folders.find(candidate => inside(candidate.rect, point))
  if (folder) return { kind: 'into', group: folder.group }
  const header = layout.headers.find(candidate => inside(candidate.rect, point))
  if (header) return { kind: 'into', group: header.group }
  const hit = layout.cells.find(cell => inside(cell.rect, point))
  if (hit) {
    const icon = hit.icon
    if (merge && !carry.includes(hit.site) && distance(point, centre(icon)) < (icon.right - icon.left) * MERGE_RADIUS) return { kind: 'merge', onto: hit.site }
    return slotBeside(layout.cells, hit, point, carry)
  }
  for (const group of new Set(layout.cells.map(cell => cell.group))) {
    const cells = layout.cells.filter(cell => cell.group === group)
    if (!inside(bounds(cells.map(cell => cell.rect)), point)) continue
    const cell = nearest(cells, point)
    if (cell) return slotBeside(layout.cells, cell, point, carry)
  }
  return { kind: 'none' }
}

type Placeable = { target: Target; anchor: Point; order: readonly [number, number] }

/** Every target "Move to…" and the keyboard can reach, in visual order, with the point each is drawn at. */
export function placeables(layout: Layout, carry: readonly SiteId[]): Placeable[] {
  const out: Placeable[] = []
  const groups = layout.dialog ? [layout.dialog.group] : [...new Set(layout.cells.map(cell => cell.group))]
  for (const group of groups) {
    const cells = layout.cells.filter(cell => cell.group === group)
    for (const cell of cells) {
      if (carry.includes(cell.site)) continue
      const { left, top, bottom } = cell.rect
      out.push({ target: { kind: 'slot', slot: { group, before: cell.site } }, anchor: { x: left, y: (top + bottom) / 2 }, order: [top, left] })
    }
    const last = cells.at(-1)
    if (last) out.push({ target: { kind: 'slot', slot: { group, before: null } }, anchor: { x: last.rect.right, y: (last.rect.top + last.rect.bottom) / 2 }, order: [last.rect.top, last.rect.right] })
  }
  if (!layout.dialog) {
    const shown = new Set<GroupId>(groups)
    const tiles = [...layout.folders, ...layout.headers.filter(header => !shown.has(header.group))]
    for (const { group, rect } of tiles) out.push({ target: { kind: 'into', group }, anchor: centre(rect), order: [rect.top, rect.left] })
  }
  return out.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
}

/**
 * Slots before each website and at the end of each group, plus folders and the headers of groups
 * with no websites shown (empty or collapsed). Merge and the remove/edit targets are drag-only.
 */
export function placeableTargets(layout: Layout, carry: readonly SiteId[]): Target[] {
  return placeables(layout, carry).map(placeable => placeable.target)
}
