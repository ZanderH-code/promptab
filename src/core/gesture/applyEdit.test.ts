import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyEdit } from './applyEdit'
import type { Edit, Group, GroupId, SiteId } from './types'

const g = (id: string, ...items: string[]): Group => ({ id, name: id.toUpperCase(), collapsed: false, items: items.map(item => ({ id: item, name: item, url: `https://${item}.example`, color: '#000000', icon: item })) })
const ids = (groups: Group[]) => groups.map(group => [group.id, group.items.map(item => item.id)])
const s = (...values: string[]) => values as SiteId[]
const groups = [g('desk', 'a', 'b', 'c'), g('fold', 'f1'), g('sect')]
const NEW = { id: 'new' as GroupId, name: 'New folder' }

describe('applyEdit', () => {
  const cases: [string, Edit, (string | string[])[][]][] = [
    ['move reorders within a group', { kind: 'move', ids: s('c'), to: { group: 'desk' as GroupId, before: 'a' as SiteId } }, [['desk', ['c', 'a', 'b']], ['fold', ['f1']], ['sect', []]]],
    ['move to the end of another group', { kind: 'move', ids: s('a'), to: { group: 'sect' as GroupId, before: null } }, [['desk', ['b', 'c']], ['fold', ['f1']], ['sect', ['a']]]],
    ['move keeps the visual order of several websites', { kind: 'move', ids: s('c', 'a'), to: { group: 'fold' as GroupId, before: 'f1' as SiteId } }, [['desk', ['b']], ['fold', ['a', 'c', 'f1']], ['sect', []]]],
    ['into appends to the group', { kind: 'into', ids: s('b'), group: 'fold' as GroupId }, [['desk', ['a', 'c']], ['fold', ['f1', 'b']], ['sect', []]]],
    ['remove drops the websites', { kind: 'remove', ids: s('a', 'f1') }, [['desk', ['b', 'c']], ['fold', []], ['sect', []]]],
    ['merge makes a new last group, target first', { kind: 'merge', ids: s('c'), onto: 'a' as SiteId, folder: NEW }, [['desk', ['b']], ['fold', ['f1']], ['sect', []], ['new', ['a', 'c']]]],
  ]
  it.each(cases)('%s', (_name, edit, expected) => expect(ids(applyEdit(groups, edit))).toEqual(expected))

  it('names the merged folder from the edit, expanded', () => {
    const folder = applyEdit(groups, { kind: 'merge', ids: s('b'), onto: 'f1' as SiteId, folder: NEW }).at(-1)
    expect(folder).toMatchObject({ id: 'new', name: 'New folder', collapsed: false })
  })

  const unchanged: [string, Edit][] = [
    ['a drop back in place', { kind: 'move', ids: s('b'), to: { group: 'desk' as GroupId, before: 'c' as SiteId } }],
    ['into the group they are already in', { kind: 'into', ids: s('a', 'b'), group: 'desk' as GroupId }],
    ['a merge onto a carried website', { kind: 'merge', ids: s('a'), onto: 'a' as SiteId, folder: NEW }],
    ['a merge with a folder id already in use', { kind: 'merge', ids: s('a'), onto: 'b' as SiteId, folder: { id: 'fold' as GroupId, name: 'x' } }],
    ['a merge onto a missing website', { kind: 'merge', ids: s('a'), onto: 'zz' as SiteId, folder: NEW }],
    ['removing nothing that exists', { kind: 'remove', ids: s('zz') }],
  ]
  it.each(unchanged)('returns the same groups for %s, so no undo step is recorded', (_name, edit) => expect(applyEdit(groups, edit)).toBe(groups))

  it('never loses or duplicates a website; remove takes exactly its ids', () => {
    const site = fc.constantFrom(...'abcdefgh'.split('')).map(id => id as SiteId)
    const groupsArb = fc.uniqueArray(site, { maxLength: 8 }).chain(sites =>
      fc.array(fc.nat(3), { minLength: sites.length, maxLength: sites.length }).map(slots =>
        [0, 1, 2, 3].map(index => g(`g${index}`, ...sites.filter((_, i) => slots[i] === index)))))
    const groupId = fc.constantFrom('g0', 'g1', 'g2', 'g3', 'nope').map(id => id as GroupId)
    const idsArb = fc.uniqueArray(site, { minLength: 1, maxLength: 4 })
    const edit: fc.Arbitrary<Edit> = fc.oneof(
      fc.record({ kind: fc.constant('move' as const), ids: idsArb, to: fc.record({ group: groupId, before: fc.option(site, { nil: null }) }) }),
      fc.record({ kind: fc.constant('into' as const), ids: idsArb, group: groupId }),
      fc.record({ kind: fc.constant('merge' as const), ids: idsArb, onto: site, folder: fc.constantFrom(NEW, { id: 'g1' as GroupId, name: 'taken' }) }),
      fc.record({ kind: fc.constant('remove' as const), ids: idsArb }),
    )
    fc.assert(fc.property(groupsArb, edit, (before, change) => {
      const all = (list: Group[]) => list.flatMap(group => group.items.map(item => item.id)).sort()
      const after = all(applyEdit(before, change))
      expect(new Set(after).size).toBe(after.length)
      const expected = change.kind === 'remove' ? all(before).filter(id => !change.ids.includes(id as SiteId)) : all(before)
      expect(after).toEqual(expected)
    }), { numRuns: 400 })
  })
})
