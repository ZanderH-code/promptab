import { describe, expect, it } from 'vitest'
import { placeableTargets, resolveTarget } from './resolveTarget'
import type { Point, SiteId, Target } from './types'
import { DESK, EDIT, FOLD, FOLDER, HEADER, PAGE, REMOVE, SECT, dialogLayout, iconCentre, layout, leftOf, rightOf, site } from './testLayout'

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
    ['the left half of a website is before it', leftOf(2, 0), carry('a'), slot('c')],
    ['the right half of a website is before the next one', rightOf(2, 0), carry('a'), slot('d')],
    ['the end of a row continues on the next row', rightOf(3, 0), carry('a'), slot('e')],
    ['the right half of the last website is the end', rightOf(0, 1), carry('a'), slot(null)],
    ['a carried website is never the one to insert before', rightOf(0, 0), carry('b'), slot('c')],
    ['a gap inside the grid picks the nearest website', { x: 140, y: 230 }, carry('a'), slot('b')],
    ['the empty page cancels', PAGE, carry('a'), { kind: 'none' }],
  ]
  it.each(cases)('%s', (_name, point, ids, expected) => expect(resolveTarget(layout, point, ids)).toEqual(expected))

  describe('with the folder dialog open', () => {
    it('only its websites count, and never merge', () => {
      expect(resolveTarget(dialogLayout, { x: 650, y: 132 }, carry('f2'))).toEqual(slot(null, FOLD))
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
  it('lists only the dialog while it is open', () => {
    expect(placeableTargets(dialogLayout, carry('f1'))).toEqual([slot('f2', FOLD), slot(null, FOLD)])
  })
})
