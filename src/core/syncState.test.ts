import { describe, expect, it } from 'vitest'
import { defaultProfile } from '../features/settings/sectionDefaults'
import type { ProfileV2 } from './schema/profile'
import { MAX_SAVED_THEMES, type SavedTheme } from './themes/library'
import {
  backupState, buildLocalState, mergeStates, parseSyncBase, parseSyncState, profileFromSynced, referencedAssetIds,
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

  it('records the Google account a base belongs to and round-trips it', async () => {
    const original = await profile('main')
    const base = stateToBase(stateFromProfiles([original], [], T0), 'user-1')
    expect(base.account).toBe('user-1')
    expect(parseSyncBase(JSON.parse(JSON.stringify(base)))).toEqual(base)
    // A base without an account (an earlier build) still parses; a malformed one is rejected.
    expect(parseSyncBase(stateToBase(stateFromProfiles([original], [], T0)))).not.toHaveProperty('account')
    expect(() => parseSyncBase({ ...base, account: 42 })).not.toThrow()
    expect(parseSyncBase({ ...base, account: 42 })).toBeNull()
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

  it('picks the layout+widgets pair by pair time, not by an unrelated newer section, and stamps both halves together', async () => {
    const main = await profile('main')
    main.layout = { ...main.layout, areas: ['overview', 'bookmarks', 'side1', 'side2'], breakpoints: undefined, columns: undefined, rows: undefined }
    main.widgets = main.widgets.map(widget => widget.id === 'date' ? { ...widget, area: 'side1' } : widget)
    // Side A repairs the coupling one way but has the newest section (theme) elsewhere.
    const localProfile = structuredClone(main)
    localProfile.theme = withAccent(localProfile, '#111111', T0).theme
    localProfile.layout = { ...localProfile.layout, areas: ['overview', 'bookmarks', 'side2'] }
    localProfile.widgets = localProfile.widgets.map(widget => widget.id === 'date' ? { ...widget, area: 'side2' } : widget)
    // Side B repairs it the other way; its pair is newer even though no other section is.
    const cloudProfile = structuredClone(main)
    cloudProfile.layout = { ...cloudProfile.layout, areas: ['overview', 'bookmarks', 'side1'] }
    const local = stateFromProfiles([localProfile], [], T0)
    local.profiles.main.sections.theme.at = T0 + 10 * HOUR
    local.profiles.main.sections.layout.at = T0 + 5 * HOUR
    local.profiles.main.sections.widgets.at = T0 + HOUR
    const cloud = stateFromProfiles([cloudProfile], [], T0)
    cloud.profiles.main.sections.layout.at = T0 + 2 * HOUR
    cloud.profiles.main.sections.widgets.at = T0 + 6 * HOUR
    const merged = mergeStates(local, cloud)
    const sections = merged.profiles.main.sections
    expect((sections.layout.value as typeof main.layout).areas).toEqual(['overview', 'bookmarks', 'side1'])
    expect((sections.widgets.value as typeof main.widgets).find(widget => widget.id === 'date')?.area).toBe('side1')
    // Both halves carry the newest of the four timestamps, so the pair stays intact on the next merge.
    expect(sections.layout.at).toBe(T0 + 6 * HOUR)
    expect(sections.widgets.at).toBe(T0 + 6 * HOUR)
  })

  it('rescues one profile deterministically when both devices deleted a different one', async () => {
    const first = await profile('first')
    const second = await profile('second')
    let cloud = stateFromProfiles([first, second], [], T0)
    // Device A deleted "first", device B deleted "second"; both agreed on the original copy.
    let baseA = stateToBase(cloud)
    let baseB = stateToBase(cloud)
    let localA: ProfileV2[] = [second]
    let localB: ProfileV2[] = [first]
    const rounds: string[][] = []
    for (let round = 0; round < 4; round++) {
      const stateA = mergeStates(buildLocalState(localA, [], baseA, T0 + (round * 2 + 1) * HOUR), cloud)
      cloud = stateA
      baseA = stateToBase(stateA)
      localA = Object.values(stateA.profiles).map(profileFromSynced)
      rounds.push(Object.keys(stateA.profiles).sort())
      const stateB = mergeStates(buildLocalState(localB, [], baseB, T0 + (round * 2 + 2) * HOUR), cloud)
      cloud = stateB
      baseB = stateToBase(stateB)
      localB = Object.values(stateB.profiles).map(profileFromSynced)
      rounds.push(Object.keys(stateB.profiles).sort())
    }
    // No ping-pong: the last syncs all agree on the same single rescued profile, stamped above its tombstone.
    expect(rounds.at(-1)).toEqual(rounds.at(-2))
    expect(rounds.at(-1)).toHaveLength(1)
    expect(Object.keys(cloud.profiles)).toEqual(rounds.at(-1))
    expect(cloud.deleted[rounds.at(-1)![0]]).toBeUndefined()
  })

  it('does not tombstone a local profile or theme when backing up', async () => {
    const main = await profile('main')
    const remote = stateFromProfiles([main], [savedTheme('a')], T0)
    // The remote copy still carries deletions for ids this device has live right now.
    remote.deleted.main = T0 + HOUR
    remote.themes.deleted.a = T0 + HOUR
    const backup = backupState([main], [savedTheme('a')], remote, T0 + 2 * HOUR)
    expect(backup.profiles.main).toBeDefined()
    expect(backup.deleted.main).toBeUndefined()
    expect(backup.themes.items.a).toBeDefined()
    expect(backup.themes.deleted.a).toBeUndefined()
  })

  it('caps a merged theme library at the saved-theme limit instead of writing an unreadable state', async () => {
    const main = await profile('main')
    const localThemes = Array.from({ length: MAX_SAVED_THEMES }, (_, index) => savedTheme(`local-${index}`, T0 + index))
    const cloudThemes = Array.from({ length: MAX_SAVED_THEMES }, (_, index) => savedTheme(`cloud-${index}`, T0 + 1000 + index))
    const local = buildLocalState([main], localThemes, null, T0)
    const cloud = stateFromProfiles([main], cloudThemes, T0 + 2000)
    const merged = mergeStates(local, cloud)
    expect(Object.keys(merged.themes.items)).toHaveLength(MAX_SAVED_THEMES)
    // The newest survive; the rest become tombstones so every device removes them.
    expect(Object.keys(merged.themes.items).sort()).toEqual(cloudThemes.map(theme => theme.id).sort())
    expect(Object.values(merged.themes.deleted)).toHaveLength(MAX_SAVED_THEMES)
    // A merged state over the limit could not be read back, which would wedge every device.
    expect(() => parseSyncState(JSON.parse(JSON.stringify(merged)))).not.toThrow()
  })

  it('breaks a full-library tie by code unit so every device drops the same theme', () => {
    // localeCompare orders a, A00..A48, B and would drop B; code-unit order ends with a.
    const ids = ['a', 'B', ...Array.from({ length: MAX_SAVED_THEMES - 1 }, (_, index) => `A${String(index).padStart(2, '0')}`)]
    expect(ids).toHaveLength(MAX_SAVED_THEMES + 1)
    const local = stateFromProfiles([], ids.map(id => savedTheme(id)), T0)
    const merged = mergeStates(local, stateFromProfiles([], [], T0))
    expect(Object.keys(merged.themes.items)).toHaveLength(MAX_SAVED_THEMES)
    expect(merged.themes.items.B).toBeDefined()
    expect(merged.themes.items.a).toBeUndefined()
    expect(merged.themes.deleted.a).toBe(T0)
  })

  it('does not read Object.prototype members as base entries', async () => {
    // A profile id may be any non-empty string, including a name inherited from Object.prototype.
    const value = await profile('constructor')
    const base = stateToBase(stateFromProfiles([value], [], T0))
    expect(Object.getPrototypeOf(base.profiles)).toBeNull()
    expect(Object.getPrototypeOf(base.deleted)).toBeNull()
    expect(Object.getPrototypeOf(base.themes.items)).toBeNull()
    expect(Object.getPrototypeOf(base.themes.deleted)).toBeNull()
    const edited = withAccent(value, '#123456', T0 + HOUR)
    const local = buildLocalState([edited], [], base, T0 + HOUR)
    // Inherited members must not leak into a timestamp (which would turn it into NaN).
    const id = 'constructor'
    expect(local.profiles[id].sections.theme.at).toBe(T0 + HOUR)
    expect(parseSyncBase(JSON.parse(JSON.stringify(base)))?.deleted).toEqual({})
  })
})
