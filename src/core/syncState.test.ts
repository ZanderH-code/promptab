import { describe, expect, it } from 'vitest'
import { defaultProfile } from '../features/settings/sectionDefaults'
import type { ProfileV2 } from './schema/profile'
import type { SavedTheme } from './themes/library'
import {
  buildLocalState, mergeStates, parseSyncBase, parseSyncState, profileFromSynced, referencedAssetIds,
  stateDiffersFromLocal, stateFromProfiles, stateIsEmpty, statePreview, stateToBase, themesFromState, valueHash,
} from './syncState'

const HOUR = 60 * 60 * 1000
const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const savedTheme = (id: string, at = T0): SavedTheme => ({ id, name: id, savedAt: new Date(at).toISOString(), pack: {} as SavedTheme['pack'] })

async function profile(id: string, name = id, updatedAt = T0): Promise<ProfileV2> {
  // defaultProfile caches and returns the same object per language; each fixture needs its own copy.
  const value = structuredClone(await defaultProfile('en'))
  value.meta.id = id
  value.meta.name = name
  value.meta.createdAt = new Date(T0).toISOString()
  value.meta.updatedAt = new Date(updatedAt).toISOString()
  return value
}

const withAccent = (value: ProfileV2, accent: string, updatedAt: number): ProfileV2 => ({
  ...value,
  theme: { ...value.theme, color: { ...value.theme.color, accent } },
  meta: { ...value.meta, updatedAt: new Date(updatedAt).toISOString() },
})

const withLanguage = (value: ProfileV2, language: ProfileV2['prefs']['language'], updatedAt: number): ProfileV2 => ({
  ...value,
  prefs: { ...value.prefs, language },
  meta: { ...value.meta, updatedAt: new Date(updatedAt).toISOString() },
})

describe('sync state document', () => {
  it('roundtrips through JSON and keeps every section', async () => {
    const main = await profile('main')
    const state = parseSyncState(JSON.parse(JSON.stringify(stateFromProfiles([main], [], T0))))
    expect(Object.keys(state.profiles)).toEqual(['main'])
    expect(state.themes.items).toEqual({})
    expect(profileFromSynced(state.profiles.main)).toEqual(main)
    expect(statePreview(state)).toMatchObject({ profiles: 1, themes: 0 })
  })

  it('marks only locally changed sections with the profile edit time', async () => {
    const original = await profile('main')
    const base = stateToBase(stateFromProfiles([original], [], T0))
    const edited = withAccent(original, '#123456', T0 + HOUR)
    const local = buildLocalState([edited], [], base, T0 + 2 * HOUR)
    // The changed section is stamped with the merge time so a clock-skewed edit still wins.
    expect(local.profiles.main.sections.theme).toMatchObject({ at: T0 + 2 * HOUR, value: edited.theme })
    expect(local.profiles.main.sections.prefs.at).toBe(T0)
    expect(parseSyncBase(JSON.parse(JSON.stringify(base)))).toEqual(base)
  })

  it('merges two devices editing different profiles without a conflict', async () => {
    const main = await profile('main')
    const work = await profile('work')
    const base = stateToBase(stateFromProfiles([main, work], [], T0))
    const local = buildLocalState([withAccent(main, '#111111', T0 + HOUR), work], [], base, T0 + HOUR)
    const cloud = buildLocalState([main, withLanguage(work, 'zh-CN', T0 + 2 * HOUR)], [], base, T0 + 2 * HOUR)
    const merged = mergeStates(local, cloud)
    const mainProfile = profileFromSynced(merged.profiles.main)
    const workProfile = profileFromSynced(merged.profiles.work)
    expect(mainProfile.theme.color.accent).toBe('#111111')
    expect(workProfile.prefs.language).toBe('zh-CN')
    expect(Object.keys(merged.profiles).sort()).toEqual(['main', 'work'])
  })

  it('merges different sections of one profile, and the newest edit wins a shared section', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const localProfile = withLanguage(withAccent(main, '#111111', T0 + HOUR), 'zh-CN', T0 + HOUR)
    const cloudProfile = withAccent(main, '#222222', T0 + 2 * HOUR)
    const merged = mergeStates(
      buildLocalState([localProfile], [], base, T0 + HOUR),
      buildLocalState([cloudProfile], [], base, T0 + 2 * HOUR),
    )
    const result = profileFromSynced(merged.profiles.main)
    expect(result.prefs.language).toBe('zh-CN')
    expect(result.theme.color.accent).toBe('#222222')
  })

  it('keeps the local value when both sides edited the same section at the same millisecond', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const merged = mergeStates(
      buildLocalState([withAccent(main, '#111111', T0 + HOUR)], [], base, T0 + HOUR),
      buildLocalState([withAccent(main, '#222222', T0 + HOUR)], [], base, T0 + HOUR),
    )
    expect(profileFromSynced(merged.profiles.main).theme.color.accent).toBe('#111111')
  })

  it('keeps at least one profile instead of merging to an empty collection', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const local = buildLocalState([], [], base, T0 + HOUR)
    const cloud = buildLocalState([main], [], base, T0)
    const merged = mergeStates(local, cloud)
    // The app always needs a profile; a lone deletion keeps the most recently touched copy.
    expect(merged.profiles.main).toBeDefined()
    expect(merged.deleted.main).toBeUndefined()
  })

  it('propagates a deletion when another profile remains', async () => {
    const main = await profile('main')
    const work = await profile('work')
    const base = stateToBase(stateFromProfiles([main, work], [], T0))
    const local = buildLocalState([work], [], base, T0 + HOUR)
    const cloud = buildLocalState([main, work], [], base, T0)
    const merged = mergeStates(local, cloud)
    expect(merged.profiles.main).toBeUndefined()
    expect(merged.deleted.main).toBe(T0 + HOUR)
    expect(merged.profiles.work).toBeDefined()
  })

  it('keeps a profile edited after another device deleted it', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const deletedAt = T0 + HOUR
    const local = buildLocalState([withAccent(main, '#123456', T0 + 2 * HOUR)], [], base, T0 + 2 * HOUR)
    const cloud = buildLocalState([], [], base, deletedAt)
    const merged = mergeStates(local, cloud)
    expect(merged.profiles.main).toBeDefined()
    expect(profileFromSynced(merged.profiles.main).theme.color.accent).toBe('#123456')
    expect(merged.deleted.main).toBeUndefined()
  })

  it('detects a pull only when the merged values change this device', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const local = buildLocalState([main], [], base, T0)
    const cloud = buildLocalState([withAccent(main, '#123456', T0 + HOUR)], [], base, T0 + HOUR)
    const merged = mergeStates(local, cloud)
    expect(stateDiffersFromLocal(merged, [main], [])).toBe(true)
    expect(stateDiffersFromLocal(local, [main], [])).toBe(false)
  })

  it('finds every asset reference in profiles and saved themes', async () => {
    const main = await profile('main')
    const id = 'a'.repeat(64)
    main.background = { type: 'image', dim: 35, image: { asset: `mnt-asset:${id}`, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    main.bookmarks.groups[0].items[0].image = `mnt-asset:${'b'.repeat(64)}`
    const state = stateFromProfiles([main], [], T0)
    state.themes.items.t = { at: T0, value: { ...savedTheme('t'), pack: { css: `.x{background:url(mnt-asset:${'c'.repeat(64)})}` } as never } }
    expect(referencedAssetIds(state).sort()).toEqual([id, 'b'.repeat(64), 'c'.repeat(64)].sort())
    expect(stateIsEmpty(state)).toBe(false)
  })

  it('hashes equal values independently of key order', () => {
    expect(valueHash({ a: 1, b: [2, { c: 3 }] })).toBe(valueHash({ b: [2, { c: 3 }], a: 1 }))
    expect(valueHash({ a: 1 })).not.toBe(valueHash({ a: 2 }))
    // JSON.stringify omits undefined keys; the hash must agree or every edit looks changed.
    expect(valueHash({ a: 1, b: undefined })).toBe(valueHash({ a: 1 }))
  })

  it('stamps a local edit above the agreed base even when the device clock is behind it', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([withAccent(main, '#123456', T0 + 2 * HOUR)], [], T0 + 2 * HOUR))
    const edited = withAccent(main, '#abcdef', T0)
    const local = buildLocalState([edited], [], base, T0)
    expect(local.profiles.main.sections.theme.at).toBe(T0 + 2 * HOUR + 1)
    const cloud = buildLocalState([withAccent(main, '#123456', T0 + 2 * HOUR)], [], base, T0 + 2 * HOUR)
    const merged = mergeStates(local, cloud)
    expect(profileFromSynced(merged.profiles.main).theme.color.accent).toBe('#abcdef')
  })

  it('stamps a deletion above the deleted profile sections despite clock skew', async () => {
    const main = withAccent(await profile('main'), '#123456', T0 + 2 * HOUR)
    const work = withAccent(await profile('work'), '#123456', T0 + 2 * HOUR)
    const base = stateToBase(stateFromProfiles([main, work], [], T0 + 2 * HOUR))
    // This device's clock says yesterday, but it deleted main after agreeing with a newer copy.
    const local = buildLocalState([work], [], base, T0)
    expect(local.deleted.main).toBe(T0 + 2 * HOUR + 1)
    const cloud = buildLocalState([main, work], [], base, T0 + 2 * HOUR)
    const merged = mergeStates(local, cloud)
    expect(merged.profiles.main).toBeUndefined()
  })

  it('merges saved themes per id with tombstones instead of replacing the whole library', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [savedTheme('a')], T0))
    const local = buildLocalState([main], [savedTheme('a'), savedTheme('b', T0 + HOUR)], base, T0 + HOUR)
    const cloud = buildLocalState([main], [], base, T0 + 2 * HOUR)
    const merged = mergeStates(local, cloud)
    expect(Object.keys(merged.themes.items)).toEqual(['b'])
    expect(merged.themes.deleted.a).toBe(T0 + 2 * HOUR)
    expect(themesFromState(merged).map(theme => theme.id)).toEqual(['b'])
  })

  it('never merges layout and widgets into a profile that fails schema validation', async () => {
    const main = await profile('main')
    // Base has an area with one widget; the two devices below each edit only one side of that coupling.
    main.layout = { ...main.layout, areas: ['overview', 'bookmarks', 'side1', 'side2'], breakpoints: undefined, columns: undefined, rows: undefined }
    main.widgets = main.widgets.map(widget => widget.id === 'date' ? { ...widget, area: 'side1' } : widget)
    const base = stateToBase(stateFromProfiles([main], [], T0))
    // Device A moves the widget to side2 (both areas still exist), so its profile is valid.
    const moved = structuredClone(main)
    moved.widgets = moved.widgets.map(widget => widget.id === 'date' ? { ...widget, area: 'side2' } : widget)
    moved.meta.updatedAt = new Date(T0 + HOUR).toISOString()
    // Device B removes the now-empty side2 area later, also valid on its own.
    const trimmed = structuredClone(main)
    trimmed.layout = { ...trimmed.layout, areas: ['overview', 'bookmarks', 'side1'] }
    trimmed.meta.updatedAt = new Date(T0 + 2 * HOUR).toISOString()
    const merged = mergeStates(buildLocalState([moved], [], base, T0 + HOUR), buildLocalState([trimmed], [], base, T0 + 2 * HOUR))
    // Taking the newer coupled pair wins over a per-section mix that would strand the widget in side2.
    expect(profileFromSynced(merged.profiles.main).widgets.find(widget => widget.id === 'date')?.area).toBe('side1')
  })
})
