import type { GridId, GroupId, Layout, Rect, SiteId } from './types'

// Test fixture. A 100×120 cell with a 64px icon at its top centre; four columns.
//   y   0– 60  [ remove 0–200 ][ edit 200–400 ]
//   y 100–220  a  b  c  d        (group desk)
//   y 240–360  e  [F folder]     (group desk, folder tile for group fold)
//   y 400–430  header of the empty group sect
export const site = (id: string) => id as SiteId
export const group = (id: string) => id as GroupId
export const GRID = 'grid' as GridId
export const DESK = group('desk'), FOLD = group('fold'), SECT = group('sect')

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height })
export const cellAt = (id: string, g: GroupId, col: number, row: number) => {
  const left = col * 100, top = 100 + row * 140
  return { site: site(id), group: g, rect: rect(left, top, 100, 120), icon: rect(left + 18, top, 64, 64) }
}
/** Centre of a cell's icon, and points on its left and right halves outside the merge radius. */
export const iconCentre = (col: number, row: number) => ({ x: col * 100 + 50, y: 100 + row * 140 + 32 })
export const leftOf = (col: number, row: number) => ({ x: col * 100 + 5, y: 100 + row * 140 + 100 })
export const rightOf = (col: number, row: number) => ({ x: col * 100 + 95, y: 100 + row * 140 + 100 })

export const layout: Layout = {
  cells: [cellAt('a', DESK, 0, 0), cellAt('b', DESK, 1, 0), cellAt('c', DESK, 2, 0), cellAt('d', DESK, 3, 0), cellAt('e', DESK, 0, 1)],
  folders: [{ group: FOLD, rect: rect(100, 240, 100, 120) }],
  headers: [{ group: SECT, rect: rect(0, 400, 400, 30) }],
  targets: [{ kind: 'remove', rect: rect(0, 0, 200, 60) }, { kind: 'edit', rect: rect(200, 0, 200, 60) }],
  dialog: null,
}
export const REMOVE = { x: 100, y: 30 }, EDIT = { x: 300, y: 30 }, FOLDER = { x: 150, y: 300 }, HEADER = { x: 200, y: 415 }, PAGE = { x: 900, y: 900 }

/** The folder dialog open over the page, showing f1 and f2. */
export const dialogLayout: Layout = {
  ...layout,
  cells: [...layout.cells, { ...cellAt('f1', FOLD, 0, 0), rect: rect(600, 100, 100, 120), icon: rect(618, 100, 64, 64) }, { ...cellAt('f2', FOLD, 0, 0), rect: rect(700, 100, 100, 120), icon: rect(718, 100, 64, 64) }],
  dialog: { group: FOLD, rect: rect(580, 80, 240, 160) },
}
