import { describe, expect, it } from 'vitest'
import { placeableTargets, resolveTarget } from './resolveTarget'
import type { Point, SiteId, Target } from './types'
import { DESK, EDIT, FOLD, FOLDER, HEADER, PAGE, REMOVE, SECT, cellAt, dialogLayout, iconCentre, layout, leftOf, rightOf, site } from './testLayout'

const slot = (before: string | null, group = DESK): Target => ({ kind: 'slot', slot: { group, before: before === null ? null : site(before) } })
const carry = (...ids: string[]) => ids.map(site) as SiteId[]

describe('resolveTarget', () => {
  const cases: [string, Point, SiteId[], Target][] = [
    ['the remove target', REMOVE, carry('a'), { kind: 'remove' }],
    ['the edit target with one website', EDIT, carry('a'), { kind: 'edit' }],
    ['the edit target with several websites is nothing', EDIT, carry('a', 'b'), { kind: 'none' }],
    ['a folder tile', FOLDER, carry('a'), { kind: 'into', group: FOLD }],
    ['a group header', HEADER, carry('a'), { kind: 'into', group: SECT }],
    ['the centre of another icon merges', iconCentre(1, 0), carry('a'), { kind: 'merge', onto: site('b') }],
    ['the centre of a carried icon is its own slot', iconCentre(0, 0), carry('a'), slot('b')],
    ['in its own group a website after the carried one moves back: drop after it', leftOf(2, 0), carry('a'), slot('d')],
    ['in its own group a website before the carried one moves on: drop before it', rightOf(1, 0), carry('c'), slot('b')],
    ['the end of a row continues on the next row', rightOf(3, 0), carry('a'), slot('e')],
    ['after the last website is the end', rightOf(0, 1), carry('a'), slot(null)],
    ['a carried website is never the one to insert before', leftOf(2, 0), carry('a', 'd'), slot('e')],
    ['from another group the left half is before a website', leftOf(2, 0), carry('x'), slot('c')],
    ['from another group the centre is before a website', { x: 250, y: 200 }, carry('x'), slot('c')],
    ['from another group the right half is after a website', rightOf(2, 0), carry('x'), slot('d')],
    ['a gap inside the grid picks the nearest website', { x: 140, y: 230 }, carry('a'), slot('c')],
    ['the empty page cancels', PAGE, carry('a'), { kind: 'none' }],
  ]
  it.each(cases)('%s', (_name, point, ids, expected) => expect(resolveTarget(layout, point, ids)).toEqual(expected))
  it('with merge off an icon centre is a slot', () => expect(resolveTarget(layout, iconCentre(1, 0), carry('x'), false)).toEqual(slot('b')))

  describe('with the folder dialog open', () => {
    it('only its websites count, and never merge', () => {
      expect(resolveTarget(dialogLayout, { x: 750, y: 132 }, carry('f1'))).toEqual(slot(null, FOLD))
      expect(resolveTarget(dialogLayout, { x: 650, y: 132 }, carry('f2'))).toEqual(slot('f1', FOLD))
      expect(resolveTarget(dialogLayout, { x: 605, y: 200 }, carry('f2'))).toEqual(slot('f1', FOLD))
    })
    it('the nearest website wins in a gap', () => {
      expect(resolveTarget(dialogLayout, { x: 590, y: 90 }, carry('f2'))).toEqual(slot('f1', FOLD))
    })
    it('anything outside it, folder tiles included, is nothing', () => {
      expect(resolveTarget(dialogLayout, iconCentre(1, 0), carry('f1'))).toEqual({ kind: 'none' })
      expect(resolveTarget(dialogLayout, FOLDER, carry('f1'))).toEqual({ kind: 'none' })
    })
  })
})

describe('placeableTargets', () => {
  it('lists slots, folders and empty groups in visual order, skipping carried websites', () => {
    expect(placeableTargets(layout, carry('b'))).toEqual([
      slot('a'), slot('c'), slot('d'), slot('e'), slot(null), { kind: 'into', group: FOLD }, { kind: 'into', group: SECT },
    ])
  })
  it('walks sections top to bottom: a shown group is reached through its slots, not its header', () => {
    const sections = {
      ...layout,
      cells: [cellAt('a', DESK, 0, 0), cellAt('b', DESK, 1, 0), cellAt('s1', SECT, 0, 2), cellAt('s2', SECT, 1, 2)],
      folders: [],
      headers: [{ group: DESK, rect: { left: 0, top: 60, right: 400, bottom: 90 } }, { group: SECT, rect: { left: 0, top: 360, right: 400, bottom: 390 } }],
    }
    expect(placeableTargets(sections, carry('a'))).toEqual([slot('b'), slot(null), slot('s1', SECT), slot('s2', SECT), slot(null, SECT)])
  })
  it('lists only the dialog while it is open', () => {
    expect(placeableTargets(dialogLayout, carry('f1'))).toEqual([slot('f2', FOLD), slot(null, FOLD)])
  })
})
