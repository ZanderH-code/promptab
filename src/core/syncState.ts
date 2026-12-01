import { parseProfileV2, type ProfileV2 } from './schema/profile'
import { MAX_SAVED_THEMES, parseSavedThemes, type SavedTheme } from './themes/library'

/**
 * The whole synced state as one document: every profile split into independent sections, each with a
 * millisecond timestamp, plus the saved theme library and deletion tombstones. Assets travel as separate
 * content-addressed files (see gdrive.ts), so this document stays small.
 */
export const SYNC_STATE_KIND = 'mnt.sync-state'
export const SYNC_STATE_VERSION = 3
const SECTION_KEYS = ['meta', 'prefs', 'theme', 'background', 'layout', 'widgets', 'bookmarks', 'search', 'custom'] as const
export type SyncSection = typeof SECTION_KEYS[number]

export type SectionEntry = { at: number; value: unknown }
export type SyncedProfile = { sections: Record<SyncSection, SectionEntry> }
export type ThemeEntry = { at: number; value: SavedTheme }
export type SyncedThemes = { items: Record<string, ThemeEntry>; deleted: Record<string, number> }
export type SyncState = {
  kind: typeof SYNC_STATE_KIND
  version: typeof SYNC_STATE_VERSION
  updatedAt: string
  profiles: Record<string, SyncedProfile>
  deleted: Record<string, number>
  themes: SyncedThemes
}

/** What this device last agreed with the cloud, kept as hashes so the local copy stays small. */
export type SyncBase = {
  version: typeof SYNC_STATE_VERSION
  /** The Google account this agreement belongs to; a base is never reused under another account. */
  account?: string
  profiles: Record<string, Record<SyncSection, { at: number; hash: string }>>
  deleted: Record<string, number>
  themes: { items: Record<string, { at: number; hash: string }>; deleted: Record<string, number> }
}

export type SyncPreview = { updatedAt: string; profiles: number; themes: number }

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const emptyRecord = <T>(): Record<string, T> => Object.create(null) as Record<string, T>

/** Key-order-independent JSON, so equal values always hash and compare the same. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  // JSON.stringify omits object keys whose value is undefined; do the same so hashes match the wire form.
  return `{${Object.keys(value as Record<string, unknown>).filter(key => (value as Record<string, unknown>)[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`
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

export function maxStateTime(state: SyncState): number {
  return Math.max(0,
    ...Object.values(state.profiles).map(maxProfileTime),
    ...Object.values(state.deleted),
    ...Object.values(state.themes.items).map(item => item.at),
    ...Object.values(state.themes.deleted))
}

/** Saved themes in a stable order, independent of the order devices happened to add them. */
export function themesFromState(state: SyncState): SavedTheme[] {
  return Object.values(state.themes.items).map(item => item.value).sort((left, right) => left.savedAt.localeCompare(right.savedAt) || left.id.localeCompare(right.id))
}

/** Compare theme libraries by content so a device does not rewrite an equal library in another order. */
export function themesEqual(left: SavedTheme[], right: SavedTheme[]): boolean {
  if (left.length !== right.length) return false
  const byId = new Map(right.map(theme => [theme.id, theme]))
  return left.every(theme => {
    const other = byId.get(theme.id)
    return !!other && valueHash(theme) === valueHash(other)
  })
}

function themesState(themes: SavedTheme[], at: (theme: SavedTheme, index: number) => number): SyncedThemes {
  const items = emptyRecord<ThemeEntry>()
  themes.forEach((theme, index) => { items[theme.id] = { at: at(theme, index), value: structuredClone(theme) } })
  return { items, deleted: emptyRecord() }
}

function sectionAt(state: SyncState): number {
  return maxStateTime(state)
}

/** Build a complete state from local data; every section starts at the profile's own edit time. */
export function stateFromProfiles(profiles: ProfileV2[], themes: SavedTheme[], now: number): SyncState {
  const state: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(now).toISOString(),
    profiles: emptyRecord(),
    deleted: emptyRecord(),
    themes: themesState(themes, () => now),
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
 * A full replacement copy for "Back up to cloud": every local value is stamped at `floor`, which is newer
 * than anything in the remote state, and remote profiles/themes missing locally become tombstones at the
 * same floor. A device that merges this copy therefore adopts it instead of resurrecting its old data.
 */
export function backupState(profiles: ProfileV2[], themes: SavedTheme[], remote: SyncState | null, floor: number): SyncState {
  const state: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(floor).toISOString(),
    profiles: emptyRecord(),
    deleted: emptyRecord(),
    themes: themesState(themes, () => floor),
  }
  const localIds = new Set(profiles.map(profile => profile.meta.id))
  for (const profile of profiles) {
    state.profiles[profile.meta.id] = {
      sections: Object.fromEntries(SECTION_KEYS.map(section => [section, { at: floor, value: structuredClone(sectionValue(profile, section)) }])) as Record<SyncSection, SectionEntry>,
    }
  }
  for (const id of Object.keys(remote?.profiles ?? {})) if (!localIds.has(id)) state.deleted[id] = floor
  // A live local profile must not inherit a remote tombstone for the same id.
  for (const [id, at] of Object.entries(remote?.deleted ?? {})) if (!localIds.has(id) && (!state.deleted[id] || state.deleted[id] < at)) state.deleted[id] = at
  const themeIds = new Set(themes.map(theme => theme.id))
  for (const id of Object.keys(remote?.themes.items ?? {})) if (!themeIds.has(id)) state.themes.deleted[id] = floor
  for (const [id, at] of Object.entries(remote?.themes.deleted ?? {})) if (!themeIds.has(id) && (!state.themes.deleted[id] || state.themes.deleted[id] < at)) state.themes.deleted[id] = at
  return state
}

/**
 * The local state as it differs from what this device last agreed with the cloud: sections whose value
 * changed take a timestamp newer than both the edit and the agreement, unchanged ones keep the agreed time,
 * and profiles or themes removed since the last agreement become tombstones.
 */
export function buildLocalState(profiles: ProfileV2[], themes: SavedTheme[], base: SyncBase | null, now: number): SyncState {
  const ids = new Set(profiles.map(profile => profile.meta.id))
  const deleted: Record<string, number> = emptyRecord()
  for (const [id, at] of Object.entries(base?.deleted ?? {})) if (!ids.has(id) && isTime(at)) deleted[id] = at
  for (const [id, agreed] of Object.entries(base?.profiles ?? {})) {
    if (ids.has(id)) continue
    const agreedAt = Math.max(0, ...Object.values(agreed).map(entry => entry.at))
    deleted[id] = Math.max(deleted[id] ?? 0, now, agreedAt + 1)
  }
  const state: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(now).toISOString(),
    profiles: emptyRecord(),
    deleted,
    themes: { items: emptyRecord(), deleted: emptyRecord() },
  }
  for (const profile of profiles) {
    const id = profile.meta.id
    // Object.hasOwn keeps ids such as "constructor" from reading an inherited member as a base entry.
    const agreed = base && Object.hasOwn(base.profiles, id) ? base.profiles[id] : undefined
    const edit = profileTime(profile)
    const resurrected = base && Object.hasOwn(base.deleted, id) ? base.deleted[id] : undefined
    state.profiles[id] = {
      sections: Object.fromEntries(SECTION_KEYS.map(section => {
        const value = structuredClone(sectionValue(profile, section))
        const known = agreed?.[section]
        const unchanged = known && known.hash === valueHash(value)
        const at = unchanged ? known.at : Math.max(edit, now, (known?.at ?? 0) + 1, (resurrected ?? 0) + 1)
        return [section, { at, value }]
      })) as Record<SyncSection, SectionEntry>,
    }
  }
  const themeIds = new Set(themes.map(theme => theme.id))
  for (const theme of themes) {
    const known = base && Object.hasOwn(base.themes.items, theme.id) ? base.themes.items[theme.id] : undefined
    const tombstone = base && Object.hasOwn(base.themes.deleted, theme.id) ? base.themes.deleted[theme.id] : undefined
    const unchanged = known && known.hash === valueHash(theme)
    const at = unchanged ? known.at : Math.max(now, (known?.at ?? 0) + 1, (tombstone ?? 0) + 1)
    state.themes.items[theme.id] = { at, value: structuredClone(theme) }
  }
  for (const [id, at] of Object.entries(base?.themes.deleted ?? {})) if (!themeIds.has(id)) state.themes.deleted[id] = at
  for (const [id, known] of Object.entries(base?.themes.items ?? {})) {
    if (themeIds.has(id)) continue
    state.themes.deleted[id] = Math.max(state.themes.deleted[id] ?? 0, now, known.at + 1)
  }
  state.updatedAt = new Date(sectionAt(state)).toISOString()
  return state
}

export function stateToBase(state: SyncState, account?: string): SyncBase {
  const base: SyncBase = { version: SYNC_STATE_VERSION, ...(account ? { account } : {}), profiles: emptyRecord(), deleted: emptyRecord(), themes: { items: emptyRecord(), deleted: emptyRecord() } }
  // Every id-keyed record is null-prototype: profile and theme ids are arbitrary strings.
  for (const [id, profile] of Object.entries(state.profiles)) {
    base.profiles[id] = Object.fromEntries(SECTION_KEYS.map(section => [section, { at: profile.sections[section].at, hash: valueHash(profile.sections[section].value) }])) as Record<SyncSection, { at: number; hash: string }>
  }
  for (const [id, at] of Object.entries(state.deleted)) base.deleted[id] = at
  for (const [id, item] of Object.entries(state.themes.items)) base.themes.items[id] = { at: item.at, hash: valueHash(item.value) }
  for (const [id, at] of Object.entries(state.themes.deleted)) base.themes.deleted[id] = at
  return base
}

export function parseSyncBase(value: unknown): SyncBase | null {
  if (!isRecord(value) || value.version !== SYNC_STATE_VERSION || !isRecord(value.profiles) || !isRecord(value.deleted) || !isRecord(value.themes)) return null
  if (!isRecord(value.themes.items) || !isRecord(value.themes.deleted)) return null
  const base: SyncBase = { version: SYNC_STATE_VERSION, profiles: emptyRecord(), deleted: emptyRecord(), themes: { items: emptyRecord(), deleted: emptyRecord() } }
  if (value.account !== undefined) {
    if (typeof value.account !== 'string') return null
    base.account = value.account
  }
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
  for (const [id, at] of Object.entries(value.deleted)) {
    if (!isTime(at)) return null
    base.deleted[id] = at
  }
  for (const [id, item] of Object.entries(value.themes.items)) {
    if (!isRecord(item) || !isTime(item.at) || typeof item.hash !== 'string') return null
    base.themes.items[id] = { at: item.at, hash: item.hash }
  }
  for (const [id, at] of Object.entries(value.themes.deleted)) {
    if (!isTime(at)) return null
    base.themes.deleted[id] = at
  }
  return base
}

/** Validate the synced state document. Section values are validated again when they become a profile. */
export function parseSyncState(raw: unknown): SyncState {
  if (!isRecord(raw) || raw.kind !== SYNC_STATE_KIND || raw.version !== SYNC_STATE_VERSION) throw new Error('Invalid sync state')
  if (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt)) || !isRecord(raw.profiles) || !isRecord(raw.deleted) || !isRecord(raw.themes)) throw new Error('Invalid sync state')
  if (!isRecord(raw.themes.items) || !isRecord(raw.themes.deleted)) throw new Error('Invalid sync state')
  const profiles: Record<string, SyncedProfile> = emptyRecord()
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
  const deleted: Record<string, number> = emptyRecord()
  for (const [id, at] of Object.entries(raw.deleted)) {
    if (!isTime(at)) throw new Error('Invalid sync state')
    deleted[id] = at
  }
  const themeValues: unknown[] = []
  const themeTimes: number[] = []
  for (const item of Object.values(raw.themes.items)) {
    if (!isRecord(item) || !isTime(item.at) || !Object.hasOwn(item, 'value')) throw new Error('Invalid sync state')
    themeValues.push(item.value)
    themeTimes.push(item.at)
  }
  const parsedThemes = parseSavedThemes(themeValues)
  const items: Record<string, ThemeEntry> = emptyRecord()
  parsedThemes.forEach((theme, index) => { items[theme.id] = { at: themeTimes[index], value: theme } })
  const themesDeleted: Record<string, number> = emptyRecord()
  for (const [id, at] of Object.entries(raw.themes.deleted)) {
    if (!isTime(at)) throw new Error('Invalid sync state')
    themesDeleted[id] = at
  }
  return {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: raw.updatedAt,
    profiles,
    deleted,
    themes: { items, deleted: themesDeleted },
  }
}

function mergeProfile(local: SyncedProfile, cloud: SyncedProfile): SyncedProfile {
  const merged = mergeSections(local, cloud)
  try { profileFromSections(merged.sections); return merged } catch { /* Fall through to a coupled pair. */ }
  // layout.areas and widget.area must agree. If independent edits broke that, keep the newer pair whole.
  const pairTime = (profile: SyncedProfile) => Math.max(profile.sections.layout.at, profile.sections.widgets.at)
  const newer = pairTime(local) >= pairTime(cloud) ? local : cloud
  // Stamp both halves with the newest of the four, so a later merge cannot split the pair again.
  const at = Math.max(local.sections.layout.at, local.sections.widgets.at, cloud.sections.layout.at, cloud.sections.widgets.at)
  const paired: SyncedProfile = {
    sections: {
      ...merged.sections,
      layout: { at, value: newer.sections.layout.value },
      widgets: { at, value: newer.sections.widgets.value },
    },
  }
  try { profileFromSections(paired.sections); return paired } catch { return newer }
}

function mergeSections(local: SyncedProfile, cloud: SyncedProfile): SyncedProfile {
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
  const deleted: Record<string, number> = emptyRecord()
  for (const [id, at] of Object.entries(cloud.deleted)) deleted[id] = at
  for (const [id, at] of Object.entries(local.deleted)) deleted[id] = Math.max(deleted[id] ?? 0, at)
  const profiles: Record<string, SyncedProfile> = emptyRecord()
  for (const id of new Set([...Object.keys(local.profiles), ...Object.keys(cloud.profiles)])) {
    const own = Object.hasOwn(local.profiles, id) ? local.profiles[id] : undefined
    const remote = Object.hasOwn(cloud.profiles, id) ? cloud.profiles[id] : undefined
    const tombstone = Object.hasOwn(deleted, id) ? deleted[id] : undefined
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
  // Never hand the app an empty collection: keep one profile and its tombstone out.
  if (!Object.keys(profiles).length) {
    const candidates = [...Object.entries(local.profiles), ...Object.entries(cloud.profiles)]
    if (candidates.length) {
      // Break ties by id so every device rescues the same profile instead of ping-ponging between two.
      const [id, profile] = candidates.reduce((best, item) => {
        const difference = maxProfileTime(item[1]) - maxProfileTime(best[1])
        return difference > 0 || (difference === 0 && item[0] < best[0]) ? item : best
      })
      // Stamp the rescue above its tombstone; otherwise the next merge would delete it again.
      const at = Math.max(maxProfileTime(profile), (Object.hasOwn(deleted, id) ? deleted[id] : 0) + 1)
      profiles[id] = {
        sections: Object.fromEntries(SECTION_KEYS.map(section => [section, { at, value: profile.sections[section].value }])) as Record<SyncSection, SectionEntry>,
      }
      delete deleted[id]
    }
  }
  const themes = mergeThemes(local.themes, cloud.themes)
  const merged: SyncState = {
    kind: SYNC_STATE_KIND,
    version: SYNC_STATE_VERSION,
    updatedAt: new Date(0).toISOString(),
    profiles,
    deleted,
    themes,
  }
  merged.updatedAt = new Date(sectionAt(merged)).toISOString()
  return merged
}

function mergeThemes(local: SyncedThemes, cloud: SyncedThemes): SyncedThemes {
  const deleted: Record<string, number> = emptyRecord()
  for (const [id, at] of Object.entries(cloud.deleted)) deleted[id] = at
  for (const [id, at] of Object.entries(local.deleted)) deleted[id] = Math.max(deleted[id] ?? 0, at)
  const items: Record<string, ThemeEntry> = emptyRecord()
  for (const id of new Set([...Object.keys(local.items), ...Object.keys(cloud.items)])) {
    const own = Object.hasOwn(local.items, id) ? local.items[id] : undefined
    const remote = Object.hasOwn(cloud.items, id) ? cloud.items[id] : undefined
    const entry = own && remote ? (remote.at > own.at ? remote : own) : (own ?? remote!)
    const tombstone = Object.hasOwn(deleted, id) ? deleted[id] : undefined
    if (tombstone === undefined || tombstone < entry.at) {
      items[id] = entry
      delete deleted[id]
    }
  }
  // Two full libraries must not merge into one the app cannot read back; keep the newest and tombstone the rest.
  const over = Object.entries(items).sort((left, right) => right[1].at - left[1].at || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)).slice(MAX_SAVED_THEMES)
  for (const [id, entry] of over) {
    deleted[id] = Math.max(deleted[id] ?? 0, entry.at)
    delete items[id]
  }
  return { items, deleted }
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
  if (!themesEqual(themes, themesFromState(state))) return true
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
    themes: Object.keys(state.themes.items).length,
  }
}

export function stateIsEmpty(state: SyncState): boolean {
  return Object.keys(state.profiles).length === 0 && Object.keys(state.themes.items).length === 0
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
  for (const item of Object.values(state.themes.items)) visit(item.value)
  return [...ids]
}

/** Asset ids used as `background.video.asset`, which need the (larger) wallpaper-video limit even without a video MIME type. */
export function videoAssetIds(state: SyncState): Set<string> {
  const ids = new Set<string>()
  for (const profile of Object.values(state.profiles)) {
    const background = profile.sections.background.value
    if (!background || typeof background !== 'object') continue
    const asset = (background as { video?: { asset?: unknown } }).video?.asset
    const match = typeof asset === 'string' ? /^mnt-asset:([a-f0-9]{64})$/.exec(asset) : null
    if (match) ids.add(match[1])
  }
  return ids
}
