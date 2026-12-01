import { describe, expect, it } from 'vitest'
import { defaultProfile } from '../features/settings/sectionDefaults'
import type { ProfileV2 } from './schema/profile'
import {
  buildLocalState, mergeStates, parseSyncBase, parseSyncState, profileFromSynced, referencedAssetIds,
  stateDiffersFromLocal, stateFromProfiles, stateIsEmpty, statePreview, stateToBase, valueHash,
} from './syncState'

const HOUR = 60 * 60 * 1000
const T0 = Date.parse('2026-01-01T00:00:00.000Z')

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
    expect(state.themes.value).toEqual([])
    expect(profileFromSynced(state.profiles.main)).toEqual(main)
    expect(statePreview(state)).toMatchObject({ profiles: 1, themes: 0 })
  })

  it('marks only locally changed sections with the profile edit time', async () => {
    const original = await profile('main')
    const base = stateToBase(stateFromProfiles([original], [], T0))
    const edited = withAccent(original, '#123456', T0 + HOUR)
    const local = buildLocalState([edited], [], base, T0 + 2 * HOUR)
    expect(local.profiles.main.sections.theme).toMatchObject({ at: T0 + HOUR, value: edited.theme })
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

  it('propagates a deletion to a device that has not edited the profile', async () => {
    const main = await profile('main')
    const base = stateToBase(stateFromProfiles([main], [], T0))
    const local = buildLocalState([], [], base, T0 + HOUR)
    const cloud = buildLocalState([main], [], base, T0)
    const merged = mergeStates(local, cloud)
    expect(merged.profiles.main).toBeUndefined()
    expect(merged.deleted.main).toBe(T0 + HOUR)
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
    state.themes = { at: T0, value: [{ id: 't', name: 't', savedAt: new Date(T0).toISOString(), pack: { kind: 'mnt.theme-pack', packVersion: 2, css: `.x{background:url(mnt-asset:${'c'.repeat(64)})}` } } as never] }
    expect(referencedAssetIds(state).sort()).toEqual([id, 'b'.repeat(64), 'c'.repeat(64)].sort())
    expect(stateIsEmpty(state)).toBe(false)
  })

  it('hashes equal values independently of key order', () => {
    expect(valueHash({ a: 1, b: [2, { c: 3 }] })).toBe(valueHash({ b: [2, { c: 3 }], a: 1 }))
    expect(valueHash({ a: 1 })).not.toBe(valueHash({ a: 2 }))
  })
})
