import { parseProfileV2, type ProfileV2 } from './schema/profile'
import { parseSavedThemes, type SavedTheme } from './themes/library'

/**
 * The whole synced state as one document: every profile split into independent sections, each with a
 * millisecond timestamp, plus the saved theme library and deletion tombstones. Assets travel as separate
 * content-addressed files (see gdrive.ts), so this document stays small.
 */
export const SYNC_STATE_KIND = 'mnt.sync-state'
export const SYNC_STATE_VERSION = 2
const SECTION_KEYS = ['meta', 'prefs', 'theme', 'background', 'layout', 'widgets', 'bookmarks', 'search', 'custom'] as const
export type SyncSection = typeof SECTION_KEYS[number]

export type SectionEntry = { at: number; value: unknown }
export type SyncedProfile = { sections: Record<SyncSection, SectionEntry> }
export type SyncState = {
  kind: typeof SYNC_STATE_KIND
  version: typeof SYNC_STATE_VERSION
  updatedAt: string
  profiles: Record<string, SyncedProfile>
  deleted: Record<string, number>
  themes: { at: number; value: SavedTheme[] }
}

/** What this device last agreed with the cloud, kept as hashes so the local copy stays small. */
export type SyncBase = {
  version: typeof SYNC_STATE_VERSION
  profiles: Record<string, Record<SyncSection, { at: number; hash: string }>>
  deleted: Record<string, number>
  themes: { at: number; hash: string }
}

export type SyncPreview = { updatedAt: string; profiles: number; themes: number }

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Key-order-independent JSON, so equal values always hash and compare the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  return `{${Object.keys(value as Record<string, unknown>).sort().map(key => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`
}

/** A non-cryptographic 64-bit FNV-style hash; only used to notice local edits against the base. */
export function valueHash(value: unknown): string {
  const text = stableStringify(value)
  let first = 0x811c9dc5
  let second = 0xc2b2ae35
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x85ebca6b)
  }
  return (first >>> 0).toString(16).padStart(8, '0') + (second >>> 0).toString(16).padStart(8, '0')
}

export function profileTime(profile: ProfileV2): number {
  const time = Date.parse(profile.meta.updatedAt)
  return Number.isFinite(time) && time >= 0 ? time : 0
}

function sectionValue(profile: ProfileV2, section: SyncSection): unknown {
  if (section === 'meta') {
    const { id, name, createdAt, builtinName } = profile.meta
    return { id, name, createdAt, ...(builtinName ? { builtinName } : {}) }
  }
  return profile[section]
}

function sectionTimes(profile: SyncedProfile): number[] {
  return SECTION_KEYS.map(section => profile.sections[section].at)
}

export function maxProfileTime(profile: SyncedProfile): number {
  return Math.max(0, ...sectionTimes(profile))
}

function sectionAt(state: SyncState): number {
  return Math.max(0,
    state.themes.at,
    ...Object.values(state.profiles).map(maxProfileTime),
    ...Object.values(state.deleted))
}

/** Build a complete state from local data; every section starts at the profile's own edit time. */
export function stateFromProfiles(profiles: ProfileV2[], themes: SavedTheme[], now: number): SyncState {
  const state: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(now).toISOString(),
    profiles: {},
    deleted: {},
    themes: { at: now, value: structuredClone(themes) },
  }
  for (const profile of profiles) {
    const at = profileTime(profile)
    state.profiles[profile.meta.id] = {
      sections: Object.fromEntries(SECTION_KEYS.map(section => [section, { at, value: structuredClone(sectionValue(profile, section)) }])) as Record<SyncSection, SectionEntry>,
    }
  }
  state.updatedAt = new Date(sectionAt(state)).toISOString()
  return state
}

/**
 * The local state as it differs from what this device last agreed with the cloud: sections whose value
 * changed take the profile's edit time, unchanged ones keep the agreed time, and profiles removed since
 * the last agreement become tombstones.
 */
export function buildLocalState(profiles: ProfileV2[], themes: SavedTheme[], base: SyncBase | null, now: number): SyncState {
  const ids = new Set(profiles.map(profile => profile.meta.id))
  const deleted: Record<string, number> = {}
  for (const [id, at] of Object.entries(base?.deleted ?? {})) if (!ids.has(id) && isTime(at)) deleted[id] = at
  for (const id of Object.keys(base?.profiles ?? {})) if (!ids.has(id)) deleted[id] = Math.max(deleted[id] ?? 0, now)
  const state: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(now).toISOString(),
    profiles: {},
    deleted,
    themes: { at: now, value: structuredClone(themes) },
  }
  for (const profile of profiles) {
    const id = profile.meta.id
    const agreed = base?.profiles[id]
    const at = profileTime(profile)
    state.profiles[id] = {
      sections: Object.fromEntries(SECTION_KEYS.map(section => {
        const value = structuredClone(sectionValue(profile, section))
        const known = agreed?.[section]
        const unchanged = known && known.hash === valueHash(value)
        return [section, { at: unchanged ? known.at : at, value }]
      })) as Record<SyncSection, SectionEntry>,
    }
  }
  const agreedThemes = base?.themes
  state.themes.at = agreedThemes && agreedThemes.hash === valueHash(state.themes.value) ? agreedThemes.at : now
  state.updatedAt = new Date(sectionAt(state)).toISOString()
  return state
}

export function stateToBase(state: SyncState): SyncBase {
  return {
    version: SYNC_STATE_VERSION,
    profiles: Object.fromEntries(Object.entries(state.profiles).map(([id, profile]) => [id,
      Object.fromEntries(SECTION_KEYS.map(section => [section, { at: profile.sections[section].at, hash: valueHash(profile.sections[section].value) }])) as Record<SyncSection, { at: number; hash: string }>,
    ])),
    deleted: { ...state.deleted },
    themes: { at: state.themes.at, hash: valueHash(state.themes.value) },
  }
}

export function parseSyncBase(value: unknown): SyncBase | null {
  if (!isRecord(value) || value.version !== SYNC_STATE_VERSION || !isRecord(value.profiles) || !isRecord(value.deleted) || !isRecord(value.themes)) return null
  if (!isTime(value.themes.at) || typeof value.themes.hash !== 'string') return null
  const base: SyncBase = { version: SYNC_STATE_VERSION, profiles: {}, deleted: {}, themes: { at: value.themes.at, hash: value.themes.hash } }
  for (const [id, profile] of Object.entries(value.profiles)) {
    if (!isRecord(profile)) return null
    const sections = {} as Record<SyncSection, { at: number; hash: string }>
    for (const section of SECTION_KEYS) {
      const entry = profile[section]
      if (!isRecord(entry) || !isTime(entry.at) || typeof entry.hash !== 'string') return null
      sections[section] = { at: entry.at, hash: entry.hash }
    }
    base.profiles[id] = sections
  }
  for (const at of Object.values(value.deleted)) if (!isTime(at)) return null
  base.deleted = Object.fromEntries(Object.entries(value.deleted) as [string, number][])
  return base
}

/** Validate the synced state document. Section values are validated again when they become a profile. */
export function parseSyncState(raw: unknown): SyncState {
  if (!isRecord(raw) || raw.kind !== SYNC_STATE_KIND || raw.version !== SYNC_STATE_VERSION) throw new Error('Invalid sync state')
  if (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt)) || !isRecord(raw.profiles) || !isRecord(raw.deleted) || !isRecord(raw.themes)) throw new Error('Invalid sync state')
  if (!isTime(raw.themes.at)) throw new Error('Invalid sync state')
  const profiles: Record<string, SyncedProfile> = {}
  for (const [id, profile] of Object.entries(raw.profiles)) {
    if (!isRecord(profile) || !isRecord(profile.sections)) throw new Error('Invalid sync state')
    const sections = {} as Record<SyncSection, SectionEntry>
    for (const section of SECTION_KEYS) {
      const entry = profile.sections[section]
      if (!isRecord(entry) || !isTime(entry.at) || !Object.hasOwn(entry, 'value')) throw new Error('Invalid sync state')
      sections[section] = { at: entry.at, value: entry.value }
    }
    if (!isRecord(sections.meta.value) || sections.meta.value.id !== id) throw new Error('Invalid sync state')
    profiles[id] = { sections }
  }
  const deleted: Record<string, number> = {}
  for (const [id, at] of Object.entries(raw.deleted)) {
    if (!isTime(at)) throw new Error('Invalid sync state')
    deleted[id] = at
  }
  return {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: raw.updatedAt,
    profiles,
    deleted,
    themes: { at: raw.themes.at, value: parseSavedThemes(raw.themes.value) },
  }
}

function mergeProfile(local: SyncedProfile, cloud: SyncedProfile): SyncedProfile {
  return {
    sections: Object.fromEntries(SECTION_KEYS.map(section => {
      const left = local.sections[section]
      const right = cloud.sections[section]
      // On an exact timestamp tie keep this device's value; the merged copy is pushed either way.
      return [section, right.at > left.at ? right : left]
    })) as Record<SyncSection, SectionEntry>,
  }
}

/**
 * Three-way merge by section timestamp; true last writer wins. Sections the other device did not touch
 * keep their previous value, so two devices editing different parts of one profile merge silently.
 * Deletions are tombstones: a deletion newer than the profile's newest section removes it everywhere.
 */
export function mergeStates(local: SyncState, cloud: SyncState): SyncState {
  const deleted: Record<string, number> = { ...cloud.deleted }
  for (const [id, at] of Object.entries(local.deleted)) deleted[id] = Math.max(deleted[id] ?? 0, at)
  const profiles: Record<string, SyncedProfile> = {}
  for (const id of new Set([...Object.keys(local.profiles), ...Object.keys(cloud.profiles)])) {
    const own = local.profiles[id]
    const remote = cloud.profiles[id]
    const tombstone = deleted[id]
    if (own && remote) {
      const profile = mergeProfile(own, remote)
      if (tombstone === undefined || tombstone < maxProfileTime(profile)) {
        profiles[id] = profile
        delete deleted[id]
      }
      continue
    }
    const survivor = own ?? remote!
    if (tombstone === undefined || tombstone < maxProfileTime(survivor)) {
      profiles[id] = survivor
      delete deleted[id]
    }
  }
  const themes = local.themes.at >= cloud.themes.at ? local.themes : cloud.themes
  const merged: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(0).toISOString(),
    profiles,
    deleted,
    themes: { at: themes.at, value: structuredClone(themes.value) },
  }
  merged.updatedAt = new Date(sectionAt(merged)).toISOString()
  return merged
}

export function profileFromSections(sections: Record<SyncSection, SectionEntry>): ProfileV2 {
  const time = Math.max(0, ...SECTION_KEYS.map(section => sections[section].at))
  const meta = sections.meta.value as Record<string, unknown>
  return parseProfileV2({
    schemaVersion: 2,
    meta: { ...meta, updatedAt: new Date(time).toISOString() },
    prefs: sections.prefs.value,
    theme: sections.theme.value,
    background: sections.background.value,
    layout: sections.layout.value,
    widgets: sections.widgets.value,
    bookmarks: sections.bookmarks.value,
    search: sections.search.value,
    custom: sections.custom.value,
  })
}

export function profileFromSynced(profile: SyncedProfile): ProfileV2 {
  return profileFromSections(profile.sections)
}

export function sectionsMatchProfile(profile: SyncedProfile, local: ProfileV2): boolean {
  return SECTION_KEYS.every(section => valueHash(profile.sections[section].value) === valueHash(sectionValue(local, section)))
}

/** Compare the merged state with the local copy without writing unchanged profiles back. */
export function stateDiffersFromLocal(state: SyncState, profiles: ProfileV2[], themes: SavedTheme[]): boolean {
  if (valueHash(themes) !== valueHash(state.themes.value)) return true
  if (Object.keys(state.profiles).length !== profiles.length) return true
  const byId = new Map(profiles.map(profile => [profile.meta.id, profile]))
  return Object.entries(state.profiles).some(([id, profile]) => {
    const local = byId.get(id)
    return !local || !sectionsMatchProfile(profile, local)
  })
}

export function statePreview(state: SyncState): SyncPreview {
  return {
    updatedAt: state.updatedAt,
    profiles: Object.keys(state.profiles).length,
    themes: state.themes.value.length,
  }
}

export function stateIsEmpty(state: SyncState): boolean {
  return Object.keys(state.profiles).length === 0 && state.themes.value.length === 0
}

/** Every `mnt-asset:<sha256>` reference in synced profiles and saved themes. */
export function referencedAssetIds(state: SyncState): string[] {
  const ids = new Set<string>()
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/mnt-asset:([a-f0-9]{64})(?![a-zA-Z0-9])/g)) ids.add(match[1])
    } else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) visit(child)
    }
  }
  for (const profile of Object.values(state.profiles)) for (const section of SECTION_KEYS) visit(profile.sections[section].value)
  visit(state.themes.value)
  return [...ids]
}
