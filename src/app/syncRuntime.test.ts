import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DriveAuthError, type DriveCloud } from '../core/gdrive'
import { DriveScopeError } from '../platform/googleAuth'
import { MessageError } from '../i18n'
import type { ProfileV2 } from '../core/schema/profile'
import { stateFromProfiles, stateToBase, type SyncState } from '../core/syncState'
import { MAX_SAVED_THEMES, type SavedTheme } from '../core/themes/library'
import { defaultProfile } from '../features/settings/sectionDefaults'
import { createProfileStore } from '../store/profile'
import { createSyncController, syncActions, useSyncStatus } from './syncRuntime'

type Data = Record<string, unknown>

/** jsdom's Blob has neither arrayBuffer nor text, so read it the way older browsers do. */
const blobBytes = (blob: Blob) => new Promise<Uint8Array>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
  reader.onerror = () => reject(reader.error)
  reader.readAsArrayBuffer(blob)
})

function area(initial: Data = {}) {
  const data: Data = { ...initial }
  return {
    data,
    async get(keys: string | string[] | null) {
      const list = keys === null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys]
      return Object.fromEntries(list.filter(key => Object.hasOwn(data, key)).map(key => [key, structuredClone(data[key])]))
    },
    async set(items: Data) { Object.assign(data, structuredClone(items)) },
    async remove(keys: string | string[]) { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key] },
  }
}

// A popup sign-in resolves to the account picked; the default matches the world's default account.
function memoryCloud(connect: () => Promise<boolean | string> = async () => 'user-1') {
  const cloud = {
    state: null as SyncState | null,
    assets: new Map<string, Blob>(),
    uploads: [] as string[],
    downloads: [] as string[],
    writes: 0,
    reads: 0,
    lists: 0,
    assetAtWrite: [] as string[][],
    removed: 0,
    fail: null as Error | null,
  }
  const api: DriveCloud = {
    async readState() { if (cloud.fail) throw cloud.fail; cloud.reads++; return cloud.state ? structuredClone(cloud.state) : null },
    async writeState(state) { if (cloud.fail) throw cloud.fail; cloud.writes++; cloud.assetAtWrite.push([...cloud.assets.keys()].sort()); cloud.state = structuredClone(state) },
    async listAssets() { if (cloud.fail) throw cloud.fail; cloud.lists++; return new Map([...cloud.assets].map(([id, blob]) => [id, { size: blob.size, files: [{ id, size: blob.size }] }])) },
    async uploadAsset(id, blob) { if (cloud.fail) throw cloud.fail; if (cloud.assets.get(id)?.size === blob.size) return; cloud.uploads.push(id); cloud.assets.set(id, blob) },
    async downloadAsset(id) { if (cloud.fail) throw cloud.fail; cloud.downloads.push(id); return cloud.assets.get(id) },
    async removeAll() { cloud.removed++; cloud.state = null; cloud.assets.clear() },
    connect: vi.fn(connect),
    disconnect: vi.fn(async () => {}),
  }
  return { cloud, api }
}

function memoryAssets(initial: Record<string, Blob> = {}) {
  const map = new Map(Object.entries(initial))
  const limits: (number | undefined)[] = []
  return {
    map,
    limits,
    api: {
      async list() { return [...map].map(([id, blob]) => ({ id, blob })) },
      async get(reference: string) { return map.get(reference.slice('mnt-asset:'.length)) },
      async add(blob: Blob, limit = 5 * 1024 * 1024) {
        limits.push(limit)
        if (blob.size > limit) throw new Error('Asset exceeds size limit')
        const digest = await crypto.subtle.digest('SHA-256', await blobBytes(blob) as BufferSource)
        const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        map.set(id, blob)
        return `mnt-asset:${id}`
      },
    },
  }
}

const savedTheme = (id: string): SavedTheme => ({ id, name: id, savedAt: '2026-01-01T00:00:00.000Z', pack: {} as SavedTheme['pack'] })

const baseProfile = async (id = 'main', accent = '#112233'): Promise<ProfileV2> => {
  // defaultProfile caches its result, so every device fixture must start from its own copy.
  const profile = structuredClone(await defaultProfile('en'))
  profile.meta = { ...profile.meta, id, name: id, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  profile.theme.color = { ...profile.theme.color, accent }
  return profile
}

const serialLock = () => {
  let tail = Promise.resolve()
  return (task: () => Promise<void>) => { const result = tail.then(task); tail = result.catch(() => {}); return result }
}

type WorldOptions = { now?: () => number; account?: () => Promise<string | undefined>; intent?: () => Promise<'delete' | 'enable' | undefined> }

async function world(profile: ProfileV2, cloud: DriveCloud, assets = memoryAssets(), authMode: 'popup' | 'redirect' = 'popup', options: WorldOptions = {}) {
  let saved: { revision: number; profiles: unknown; history: unknown } | null = {
    revision: 1,
    profiles: { activeProfileId: profile.meta.id, profiles: { [profile.meta.id]: profile } },
    history: { profiles: {} },
  }
  const persistence = {
    async read() { return structuredClone(saved) },
    async write(data: { profiles: unknown; history: unknown }, revision: number | null) {
      if ((saved?.revision ?? null) !== revision) throw new Error('Profile revision conflict')
      saved = structuredClone({ ...data, revision: (revision ?? 0) + 1 })
      return { revision: saved.revision }
    },
  }
  const store = createProfileStore({ persistence, initialProfile: profile })
  await store.getState().initialize()
  const local = area()
  const session = area()
  const themeListeners = new Set<() => void>()
  const themes = {
    value: [] as SavedTheme[],
    api: {
      read: async () => structuredClone(themes.value),
      write: async (value: SavedTheme[]) => { themes.value = structuredClone(value); for (const listener of themeListeners) listener() },
      subscribe: (listener: () => void) => { themeListeners.add(listener); return () => { themeListeners.delete(listener) } },
    },
  }
  const lock = serialLock()
  const controller = createSyncController(store, { local, cloud, session, themes: themes.api, assets: assets.api, authMode, account: async () => 'user-1', ...options }, lock)
  return { store, local, session, themes, controller, assets, lock, persistence }
}

const edit = (profile: ProfileV2, change: (profile: ProfileV2) => void, at: number): ProfileV2 => {
  const next = structuredClone(profile)
  change(next)
  next.meta.updatedAt = new Date(at).toISOString()
  return next
}

const accentOf = (store: ReturnType<typeof createProfileStore>, id = 'main') => store.getState().profiles[id].theme.color.accent

describe('Google Drive sync runtime', () => {
  beforeEach(() => { syncActions.dismiss() })

  it('backs up automatically on the first sign-in when the cloud is empty', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    expect(w.local.data['mnt.gdrive.authPending']).toBeUndefined()
    expect(cloud.state?.profiles.main).toBeDefined()
    expect(cloud.writes).toBe(1)
    expect(readSyncStatusSnapshot().enabled).toBe(true)
    w.controller.stop()
  })

  it('offers exactly restore or back up when the cloud already has data', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#654321'), api)
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(readSyncStatusSnapshot().status).toBe('choose')
    expect(cloud.writes).toBe(0)
    expect(accentOf(w.store)).toBe('#654321')

    await w.controller.restore()
    expect(accentOf(w.store)).toBe('#123456')
    expect(readSyncStatusSnapshot()).toMatchObject({ choice: null, canUndo: true, status: 'pulled' })
    w.controller.stop()
  })

  it('backs up over an existing cloud copy when the person chooses that side', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#654321'), api)
    await w.controller.signIn()
    await w.controller.backup()
    expect(accentOf(w.store)).toBe('#654321')
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#654321')
    expect(readSyncStatusSnapshot().choice).toBeNull()
    w.controller.stop()
  })

  it('merges edits from two devices without a conflict banner', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    const t1 = Date.now() + 1_000
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, t1))
    await first.controller.syncNow()
    const t2 = t1 + 1_000
    await second.store.getState().updateProfile('main', profile => edit(profile, next => { next.prefs.language = 'zh-CN' }, t2))
    await second.controller.syncNow()

    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#111111')
    expect((cloud.state?.profiles.main.sections.prefs.value as { language: string }).language).toBe('zh-CN')

    await first.controller.syncNow()
    expect(accentOf(first.store)).toBe('#111111')
    expect(first.store.getState().profiles.main.prefs.language).toBe('zh-CN')
    expect(accentOf(second.store)).toBe('#111111')
    expect(second.store.getState().profiles.main.prefs.language).toBe('zh-CN')
    expect(readSyncStatusSnapshot().choice).toBeNull()
    expect(readSyncStatusSnapshot().status).not.toBe('choose')
    first.controller.stop()
    second.controller.stop()
  })

  it('lets the newest edit win when both devices change the same field', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    const t1 = Date.now() + 1_000
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, t1))
    await first.controller.syncNow()
    const t2 = t1 + 1_000
    await second.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#222222' }, t2))
    await second.controller.syncNow()
    await first.controller.syncNow()

    expect(accentOf(first.store)).toBe('#222222')
    expect(accentOf(second.store)).toBe('#222222')
    first.controller.stop()
    second.controller.stop()
  })

  it('propagates a profile deletion to the other device', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    await first.store.getState().createProfile(await baseProfile('work'))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(Object.keys(second.store.getState().profiles).sort()).toEqual(['main', 'work'])

    await first.store.getState().deleteProfile('work')
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(second.store.getState().profiles.work).toBeUndefined()
    expect(second.store.getState().archived.work).toBeDefined()
    first.controller.stop()
    second.controller.stop()
  })

  it('uploads a referenced asset once and downloads it only where it is missing', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
    const firstAssets = memoryAssets()
    const reference = await firstAssets.api.add(blob)
    const id = reference.slice('mnt-asset:'.length)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }

    const { cloud, api } = memoryCloud()
    const first = await world(profile, api, firstAssets)
    await first.controller.signIn()
    expect(cloud.uploads).toEqual([id])
    expect(cloud.assets.has(id)).toBe(true)
    await first.controller.syncNow()
    expect(cloud.uploads).toEqual([id])

    const secondAssets = memoryAssets()
    const second = await world(await baseProfile(), api, secondAssets)
    await second.controller.signIn()
    await second.controller.restore()
    expect(cloud.downloads).toEqual([id])
    expect(secondAssets.map.has(id)).toBe(true)
    await second.controller.syncNow()
    expect(cloud.downloads).toEqual([id])
    first.controller.stop()
    second.controller.stop()
  })

  it('undoes the most recent pull and pushes the restored state', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    expect(accentOf(second.store)).toBe('#112233')

    const t1 = Date.now() + 1_000
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, t1))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')

    await second.controller.undo()
    expect(accentOf(second.store)).toBe('#112233')
    // The restored value wins the next merge instead of being re-pulled.
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#112233')
    expect(readSyncStatusSnapshot().canUndo).toBe(false)
    first.controller.stop()
    second.controller.stop()
  })

  it('asks for a choice instead of merging when this device has no shared base (another account)', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    const other = await baseProfile('main', '#445566')
    cloud.state = stateFromProfiles([other], [], Date.parse('2026-03-01T00:00:00.000Z'))
    delete w.local.data['mnt.sync.base.v2']
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(accentOf(w.store)).toBe('#112233')
    w.controller.stop()
  })

  it('refuses to resolve a first-run choice after the Google account changed', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    const remote = await baseProfile('main', '#123456')
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })

    account = 'user-2'
    await w.controller.restore()
    // The copy was read under user-1; applying it under user-2 would import a stranger's folder.
    expect(accentOf(w.store)).toBe('#112233')
    expect(w.local.data['mnt.sync.base.v2']).toBeUndefined()
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true })

    await w.controller.backup()
    expect(cloud.writes).toBe(0)
    w.controller.stop()
  })

  it('refuses to undo a first-run restore after the Google account changed', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    cloud.state = stateFromProfiles([await baseProfile('main', '#123456')], [], Date.parse('2026-02-01T00:00:00.000Z'))
    await w.controller.signIn()
    await w.controller.restore()
    expect(accentOf(w.store)).toBe('#123456')

    account = 'user-2'
    await w.controller.undo()
    // The undo copy belongs to the old account's cloud; it must not be re-applied elsewhere.
    expect(accentOf(w.store)).toBe('#123456')
    expect(w.local.data['mnt.sync.base.v2']).toMatchObject({ account: 'user-1' })
    expect(readSyncStatusSnapshot()).toMatchObject({ canUndo: false, needsSignIn: true })
    w.controller.stop()
  })

  it('refuses to sync a base recorded under a different Google account', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.base.v2']).toMatchObject({ account: 'user-1' })

    account = 'user-2'
    const writes = cloud.writes
    await w.controller.syncNow()
    // The base belongs to user-1's folder; user-2's token must not read or write it.
    expect(cloud.writes).toBe(writes)
    expect(readSyncStatusSnapshot().needsSignIn).toBe(true)
    w.controller.stop()
  })

  it('refuses to delete when another tab switched this device to a different account', async () => {
    const { cloud, api } = memoryCloud()
    let account: string | undefined = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.base.v2']).toMatchObject({ account: 'user-1' })
    // Another tab picks user-2: the auth layer clears the shared base, so it cannot be compared against.
    account = 'user-2'
    delete w.local.data['mnt.sync.base.v2']
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(0)
    expect(api.connect).toHaveBeenCalledTimes(1)
    expect(readSyncStatusSnapshot().needsSignIn).toBe(true)
    w.controller.stop()
  })

  it('refuses to delete when another tab signed out, even if Google would pick a default account', async () => {
    const { cloud, api } = memoryCloud()
    let account: string | undefined = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    account = undefined
    w.local.data['mnt.sync.enabled'] = false
    delete w.local.data['mnt.sync.base.v2']
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(0)
    expect(readSyncStatusSnapshot().enabled).toBe(false)
    w.controller.stop()
  })

  it('binds an expired-session Delete sign-in to the account this tab showed', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    const read = api.readState
    api.readState = async () => { throw new DriveAuthError() }
    await w.controller.syncNow()
    api.readState = read
    expect(readSyncStatusSnapshot().needsSignIn).toBe(true)
    const remove = vi.spyOn(api, 'removeAll')
    await w.controller.deleteCloud()
    // The sign-in may only return user-1; the auth layer refuses any other pick without switching accounts.
    expect(api.connect).toHaveBeenLastCalledWith('delete', 'user-1')
    expect(remove).toHaveBeenCalledWith('user-1')
    expect(cloud.removed).toBe(1)
    w.controller.stop()
  })

  it('refuses to undo a pull after the Google account changed', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')
    account = 'user-2'
    const writes = cloud.writes
    await second.controller.undo()
    // The pre-pull snapshot belongs to user-1's history; it is neither applied nor pushed under user-2.
    expect(accentOf(second.store)).toBe('#111111')
    expect(cloud.writes).toBe(writes)
    first.controller.stop()
    second.controller.stop()
  })

  it('leaves sync off when the person declines the Google prompt', async () => {
    const { cloud, api } = memoryCloud(async () => false)
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    expect(cloud.writes).toBe(0)
    expect(readSyncStatusSnapshot()).toMatchObject({ enabled: false, status: 'signInFailed' })
    w.controller.stop()
  })

  it('announces an expired sign-in once per browser session', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    cloud.fail = new DriveAuthError()
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true, status: 'reauth' })
    w.controller.stop()
    act(() => { syncActions.dismiss() })

    const next = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'popup', account: async () => 'user-1' }, () => Promise.resolve())
    await next.syncNow()
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true, status: null })
    next.stop()
  })

  it('resumes after a web re-sign-in instead of asking which copy to keep', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    w.controller.stop()
    const resumed = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', account: async () => 'user-1' }, () => Promise.resolve())
    await resumed.signIn()
    expect(w.local.data['mnt.gdrive.authPending']).toBeUndefined()
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    resumed.stop()
  })

  it('signs out without deleting the cloud copy, and deletes the copy on request', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    const snapshot = JSON.stringify(cloud.state)
    await w.controller.signOut()
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    expect(JSON.stringify(cloud.state)).toBe(snapshot)
    expect(readSyncStatusSnapshot().status).toBe('off')

    await w.controller.signIn()
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(1)
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    expect(readSyncStatusSnapshot().status).toBe('deleted')
    w.controller.stop()
  })

  it('removes the old browser-sync keys once', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    w.local.data['mnt.sync.provider'] = 'browser'
    w.local.data['mnt.sync.base'] = { local: 'a', cloud: 'b' }
    w.local.data['mnt.sync.base.gdrive'] = { local: 'a', cloud: 'b' }
    await w.controller.syncNow()
    expect(w.local.data['mnt.sync.provider']).toBeUndefined()
    expect(w.local.data['mnt.sync.base']).toBeUndefined()
    expect(w.local.data['mnt.sync.base.gdrive']).toBeUndefined()
    expect(w.local.data['mnt.sync.cleanup.v2']).toBe(true)
    w.controller.stop()
  })

  it('does not enroll a 0.28 browser-sync user in Drive', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    w.local.data['mnt.sync.enabled'] = true
    // No provider means the oldest browser-sync release; either way it must not start a Drive backup.
    await w.controller.syncNow()
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    expect(cloud.writes).toBe(0)
    w.controller.stop()
  })

  it('backs up by replacing the cloud, tombstoning profiles this device never had', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile('main', '#aaaaaa'), api)
    await first.controller.signIn()
    await first.store.getState().createProfile(await baseProfile('work', '#cccccc'))
    await first.controller.syncNow()
    expect(cloud.state?.profiles.work).toBeDefined()

    const second = await world(await baseProfile('main', '#bbbbbb'), api)
    await second.controller.signIn()
    expect(readSyncStatusSnapshot().status).toBe('choose')
    await second.controller.backup()
    // The backup is a replacement, not a merge: the other device's profile becomes a tombstone.
    expect(cloud.state?.profiles.work).toBeUndefined()
    expect(cloud.state?.deleted.work).toBeGreaterThan(0)
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#bbbbbb')
    const backup = JSON.stringify(cloud.state)

    await first.controller.syncNow()
    expect(accentOf(first.store)).toBe('#bbbbbb')
    expect(first.store.getState().profiles.work).toBeUndefined()
    // Nothing to push after adopting the backup; the cloud must equal what the backup wrote.
    expect(JSON.stringify(cloud.state)).toBe(backup)
    first.controller.stop()
    second.controller.stop()
  })

  it('undoes a first-run restore locally, keeps the cloud and returns to the choice', async () => {
    const remote = await baseProfile('main', '#123456')
    const extra = await baseProfile('work', '#654321')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote, extra], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#112233'), api)
    await w.controller.signIn()
    await w.controller.restore()
    expect(accentOf(w.store)).toBe('#123456')

    await w.controller.undo()
    expect(accentOf(w.store)).toBe('#112233')
    expect(w.local.data['mnt.sync.base.v2']).toBeUndefined()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 2 })
    // No tombstones or sections were pushed: the other device's copy is untouched.
    expect(cloud.writes).toBe(0)
    expect(Object.keys(cloud.state!.profiles).sort()).toEqual(['main', 'work'])
    expect(cloud.state!.deleted).toEqual({})
    w.controller.stop()
  })

  it('asks for a new choice when the account changes after a first-run restore', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#112233'), api)
    await w.controller.signIn()
    await w.controller.restore()
    expect(readSyncStatusSnapshot().status).toBe('pulled')

    // onAccountChange clears the base; the resolved choice must not swallow the next account's copy.
    delete w.local.data['mnt.sync.base.v2']
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(readSyncStatusSnapshot().status).toBe('choose')
    expect(accentOf(w.store)).toBe('#123456')
    w.controller.stop()
  })

  it('undo never deletes a profile another device added after the pull', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    await first.store.getState().createProfile(await baseProfile('extra'))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(second.store.getState().profiles.extra).toBeDefined()

    await second.controller.undo()
    expect(cloud.state?.profiles.extra).toBeDefined()
    expect(second.store.getState().profiles.extra).toBeDefined()
    first.controller.stop()
    second.controller.stop()
  })

  it('pushes an edit imported with yesterday\'s timestamp instead of dropping it', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    await second.store.getState().importBackupCollection({ profiles: [{
      ...structuredClone(second.store.getState().profiles.main),
      theme: { ...second.store.getState().profiles.main.theme, color: { ...second.store.getState().profiles.main.theme.color, accent: '#abcdef' } },
      // A backup file keeps the old edit time.
      meta: { ...second.store.getState().profiles.main.meta, updatedAt: '2025-01-01T00:00:00.000Z' },
    }], activeProfileId: 'main' }, undefined, second.store.getState().revision)
    await second.controller.syncNow()
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#abcdef')
    first.controller.stop()
    second.controller.stop()
  })

  it('restores an archived profile after its deletion already synced', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    await first.controller.signIn()
    await first.store.getState().createProfile(await baseProfile('work', '#998877'))
    await first.controller.syncNow()

    const second = await world(await baseProfile(), api)
    await second.controller.signIn()
    await second.controller.restore()
    expect(second.store.getState().profiles.work).toBeDefined()

    await first.store.getState().deleteProfile('work')
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(second.store.getState().profiles.work).toBeUndefined()

    await second.store.getState().restoreArchivedProfile('work')
    await second.controller.syncNow()
    expect(cloud.state?.profiles.work).toBeDefined()
    expect(cloud.state?.deleted.work).toBeUndefined()
    first.controller.stop()
    second.controller.stop()
  })

  it('resumes a popup re-sign-in through reconcile instead of the first-run choice', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    await w.controller.syncNow()
    const reads = cloud.reads
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).toBeNull()
    expect(readSyncStatusSnapshot().status).not.toBe('choose')
    expect(cloud.reads).toBeGreaterThan(reads)
    w.controller.stop()
  })

  it('does not turn off working sync when a re-sign-in is cancelled or fails', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    vi.mocked(api.connect!).mockResolvedValueOnce(false)
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    expect(readSyncStatusSnapshot()).toMatchObject({ enabled: true, status: 'signInFailed' })

    vi.mocked(api.connect!).mockRejectedValueOnce(new Error('network'))
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    expect(readSyncStatusSnapshot().enabled).toBe(true)
    w.controller.stop()
  })

  it('stores enabled only after the popup sign-in succeeds', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    let enabledDuringConnect: unknown = 'unset'
    vi.mocked(api.connect!).mockImplementationOnce(async () => {
      enabledDuringConnect = w.local.data['mnt.sync.enabled']
      return true
    })
    await w.controller.signIn()
    expect(enabledDuringConnect).toBeUndefined()
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    w.controller.stop()
  })

  it('resets the sign-in guard after a failed redirect so a retry can run', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    vi.mocked(api.connect!).mockRejectedValueOnce(new Error('popup blocked'))
    await w.controller.signIn()
    vi.mocked(api.connect!).mockResolvedValueOnce(true)
    await w.controller.signIn()
    expect(api.connect).toHaveBeenCalledTimes(2)
    w.controller.stop()
  })

  it('uploads referenced assets before writing the state document', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
    const assets = memoryAssets()
    const reference = await assets.api.add(blob)
    const id = reference.slice('mnt-asset:'.length)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const { cloud, api } = memoryCloud()
    await (await world(profile, api, assets)).controller.signIn()
    expect(cloud.assetAtWrite).toHaveLength(1)
    expect(cloud.assetAtWrite[0]).toContain(id)
  })

  it('fetches a referenced asset again when local storage lost it, even with no data changes', async () => {
    const blob = new Blob([new Uint8Array([5, 6, 7])], { type: 'image/png' })
    const firstAssets = memoryAssets()
    const reference = await firstAssets.api.add(blob)
    const id = reference.slice('mnt-asset:'.length)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const { cloud, api } = memoryCloud()
    const first = await world(profile, api, firstAssets)
    await first.controller.signIn()

    const second = await world(await baseProfile(), api)
    await second.controller.signIn()
    await second.controller.restore()
    expect(second.assets.map.has(id)).toBe(true)
    second.assets.map.clear()
    await second.controller.syncNow()
    expect(cloud.downloads.filter(item => item === id)).toHaveLength(2)
    expect(second.assets.map.has(id)).toBe(true)
    first.controller.stop()
    second.controller.stop()
  })

  it('allows the wallpaper video limit when downloading a video asset', async () => {
    const blob = new Blob([new Uint8Array([8, 8, 8])], { type: 'video/mp4' })
    const firstAssets = memoryAssets()
    const reference = await firstAssets.api.add(blob, 30 * 1024 * 1024)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const { api } = memoryCloud()
    const first = await world(profile, api, firstAssets)
    await first.controller.signIn()

    const second = await world(await baseProfile(), api)
    await second.controller.signIn()
    await second.controller.restore()
    // Assets.add defaults to the 5 MB image limit; videos must be passed the 30 MB wallpaper limit.
    expect(second.assets.limits.every(limit => limit === 30 * 1024 * 1024)).toBe(true)
    first.controller.stop()
    second.controller.stop()
  })

  it('schedules a sync after a saved theme changes', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    vi.useFakeTimers()
    try {
      await w.themes.api.write([savedTheme('theme-a')])
      await vi.advanceTimersByTimeAsync(2_100)
    } finally { vi.useRealTimers() }
    expect(cloud.state?.themes.items['theme-a']).toBeDefined()
    w.controller.stop()
  })

  it('lists cloud files once per sync even with several referenced assets', async () => {
    const assets = memoryAssets()
    const one = await assets.api.add(new Blob([new Uint8Array([1])], { type: 'image/png' }))
    const two = await assets.api.add(new Blob([new Uint8Array([2])], { type: 'image/png' }))
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: one, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    profile.bookmarks.groups[0].items.push({ id: 'a', name: 'A', url: 'https://a.example', color: '#000000', icon: 'a', image: two })
    const { cloud, api } = memoryCloud()
    const w = await world(profile, api, assets)
    await w.controller.signIn()
    cloud.lists = 0
    await w.controller.syncNow()
    expect(cloud.lists).toBe(1)
    w.controller.stop()
  })

  it('does not sync just because this device switched its active profile', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    await w.store.getState().createProfile(await baseProfile('work'))
    await w.controller.syncNow()
    cloud.reads = 0
    vi.useFakeTimers()
    try {
      await w.store.getState().switchProfile('work')
      await vi.advanceTimersByTimeAsync(2_100)
    } finally { vi.useRealTimers() }
    expect(cloud.reads).toBe(0)
    w.controller.stop()
  })

  it('clears a stale first-run choice after another tab resolved it', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#112233'), api)
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().status).toBe('choose')

    // Another tab shares the same local storage and resolves the choice by restoring.
    const other = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'popup', account: async () => 'user-1' }, serialLock())
    await other.signIn()
    await other.restore()
    expect(w.local.data['mnt.sync.base.v2']).toBeDefined()

    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).toBeNull()
    expect(readSyncStatusSnapshot().status).not.toBe('choose')
    expect(accentOf(w.store)).toBe('#123456')
    other.stop()
    w.controller.stop()
  })

  it('asks for the choice again when the account changes while the cloud is being read', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    const writes = cloud.writes
    const other = edit(await baseProfile('main', '#999999'), () => {}, Date.parse('2026-05-01T00:00:00.000Z'))
    const realRead = api.readState.bind(api)
    // A token refresh can notice a different Google account and clear the saved base mid-reconcile.
    api.readState = vi.fn(async () => {
      delete w.local.data['mnt.sync.base.v2']
      cloud.state = stateFromProfiles([other], [], Date.parse('2026-05-01T00:00:00.000Z'))
      return realRead()
    })
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(cloud.writes).toBe(writes)
    expect(accentOf(w.store)).toBe('#112233')
    w.controller.stop()
  })

  it('does not write into a different account that appears during the asset sync', async () => {
    const blob = new Blob([new Uint8Array([9, 9, 9])], { type: 'image/png' })
    const assets = memoryAssets()
    const reference = await assets.api.add(blob)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    let account = 'user-1'
    const { cloud, api } = memoryCloud()
    const w = await world(profile, api, assets, 'popup', { account: async () => account })
    await w.controller.signIn()
    const writes = cloud.writes
    await w.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#0f0f0f' }, Date.now() + 1_000))

    const other = edit(await baseProfile('main', '#999999'), () => {}, Date.parse('2026-05-01T00:00:00.000Z'))
    const realList = api.listAssets.bind(api)
    let switched = false
    api.listAssets = async () => {
      if (!switched) {
        switched = true
        // A silent token refresh notices user-2; the auth layer clears the base it belongs to.
        account = 'user-2'
        delete w.local.data['mnt.sync.base.v2']
        cloud.state = stateFromProfiles([other], [], Date.parse('2026-05-01T00:00:00.000Z'))
      }
      return realList()
    }
    await w.controller.syncNow()
    // The in-flight merge belongs to the old account, so it must ask instead of writing over the new one.
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(cloud.writes).toBe(writes)
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#999999')
    expect(accentOf(w.store)).toBe('#0f0f0f')
    w.controller.stop()
  })

  it('can undo a first-run restore after the debounced sync would have cleared the choice', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#112233'), api)
    vi.useFakeTimers()
    try {
      await w.controller.signIn()
      await w.controller.restore()
      expect(accentOf(w.store)).toBe('#123456')
      // Let any debounced sync the controller's own writes scheduled run.
      await vi.advanceTimersByTimeAsync(2_500)
      await w.controller.undo()
    } finally { vi.useRealTimers() }
    expect(accentOf(w.store)).toBe('#112233')
    expect(w.local.data['mnt.sync.base.v2']).toBeUndefined()
    expect(readSyncStatusSnapshot().choice).toMatchObject({ profiles: 1 })
    expect(readSyncStatusSnapshot().status).toBe('choose')
    expect(cloud.writes).toBe(0)
    w.controller.stop()
  })

  it('starts the popup sign-in before awaiting local storage so the click gesture survives', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    const order: string[] = []
    const realGet = w.local.get
    w.local.get = async (keys: string | string[] | null) => { order.push('get'); return realGet(keys) }
    vi.mocked(api.connect!).mockImplementationOnce(async () => { order.push('connect'); return true })
    await w.controller.signIn()
    expect(order[0]).toBe('connect')
    w.controller.stop()
  })

  it('does not upload an asset back to Drive after downloading it', async () => {
    const blob = new Blob([new Uint8Array([7, 7, 7, 7])], { type: 'image/png' })
    const firstAssets = memoryAssets()
    const reference = await firstAssets.api.add(blob)
    const id = reference.slice('mnt-asset:'.length)
    const profile = await baseProfile()
    profile.background = { type: 'image', dim: 35, image: { asset: reference, blur: 0, grayscale: 0, scale: 1, vignette: 0, position: 'center' } }
    const { api } = memoryCloud()
    const first = await world(profile, api, firstAssets)
    await first.controller.signIn()

    const second = await world(await baseProfile(), api)
    // A stale larger copy is listed, but the download returns the good bytes; do not re-upload them.
    const realList = api.listAssets.bind(api)
    api.listAssets = async () => {
      const assets = await realList()
      assets.set(id, { size: blob.size + 9, files: [{ id, size: blob.size }] })
      return assets
    }
    const upload = vi.spyOn(api, 'uploadAsset')
    await second.controller.signIn()
    await second.controller.restore()
    expect(second.assets.map.has(id)).toBe(true)
    expect(upload).not.toHaveBeenCalled()
    first.controller.stop()
    second.controller.stop()
  })

  it('does not restore a stale choice another tab already resolved', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.parse('2026-02-01T00:00:00.000Z'))
    const w = await world(await baseProfile('main', '#654321'), api)
    await w.controller.signIn()
    // Another tab agreed with the cloud in the meantime, so this tab's choice screen is stale.
    w.local.data['mnt.sync.base.v2'] = stateToBase(stateFromProfiles([await baseProfile('main', '#654321')], [], Date.now()))
    await w.controller.restore()
    expect(accentOf(w.store)).toBe('#654321')
    expect(readSyncStatusSnapshot().choice).toBeNull()
    w.controller.stop()
  })

  it('re-reads and re-merges when another tab commits during a pull', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()

    const realImport = second.store.getState().importBackupCollection
    let calls = 0
    second.store.setState({
      importBackupCollection: async (incoming, library, expectedRevision) => {
        if (calls++ === 0) throw new MessageError('error.changedInAnotherTab')
        return realImport(incoming, library, expectedRevision)
      },
    })
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')
    expect(readSyncStatusSnapshot().status).not.toBe('error')
    first.controller.stop()
    second.controller.stop()
  })

  it('does not schedule a redundant sync after its own pull', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // Drop any debounce scheduled before the pull so only the pull's own notifications are measured.
      await vi.advanceTimersByTimeAsync(2_500)
      await second.controller.syncNow()
      expect(accentOf(second.store)).toBe('#111111')
      const reads = cloud.reads
      // The import published exactly one revision. That is the controller's own commit, not an edit to sync.
      await vi.advanceTimersByTimeAsync(2_500)
      expect(cloud.reads).toBe(reads)
    } finally { vi.useRealTimers() }
    first.controller.stop()
    second.controller.stop()
  })

  it('syncs a theme change made while a themed import is writing its own themes', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await vi.advanceTimersByTimeAsync(2_500)
      await first.themes.api.write([savedTheme('remote')])
      await first.controller.syncNow()

      const persist = second.persistence.write
      let injected = false
      second.persistence.write = async (data, revision) => {
        const result = await persist(data, revision)
        // Another tab saves a theme after this import's own theme write, before its profile commit.
        if (!injected) {
          injected = true
          await second.themes.api.write([...second.themes.value, savedTheme('mid-import')])
        }
        return result
      }
      await second.controller.syncNow()
      expect(second.themes.value.map(theme => theme.id)).toContain('mid-import')
      await vi.advanceTimersByTimeAsync(2_500)
    } finally { vi.useRealTimers() }
    // Only the controller's own write is its own; the change made during the import still reached Drive.
    expect(cloud.state?.themes.items['mid-import']).toBeDefined()
    first.controller.stop()
    second.controller.stop()
  })

  it('syncs a theme change made while a profile-only pull is being applied', async () => {
    const { cloud, api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()

    const realImport = second.store.getState().importBackupCollection
    second.store.setState({
      importBackupCollection: async (incoming, library, expectedRevision) => {
        // The import only writes profiles, so a theme library change in this window is not the controller's own.
        await second.themes.api.write([savedTheme('mid-import')])
        return realImport(incoming, library, expectedRevision)
      },
    })
    vi.useFakeTimers()
    try {
      await second.controller.syncNow()
      expect(accentOf(second.store)).toBe('#111111')
      await vi.advanceTimersByTimeAsync(2_500)
    } finally { vi.useRealTimers() }
    expect(cloud.state?.themes.items['mid-import']).toBeDefined()
    first.controller.stop()
    second.controller.stop()
  })

  it('does not re-apply an undo over a commit another tab made during its import', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')

    const realImport = second.store.getState().importBackupCollection
    let calls = 0
    second.store.setState({
      importBackupCollection: async (incoming, library, expectedRevision) => {
        if (calls++ === 0) throw new MessageError('error.changedInAnotherTab')
        return realImport(incoming, library, expectedRevision)
      },
    })
    await second.controller.undo()
    // The undo lost the race; retrying would overwrite whatever the other tab committed.
    expect(calls).toBe(1)
    expect(accentOf(second.store)).toBe('#111111')
    expect(readSyncStatusSnapshot()).toMatchObject({ status: 'undoUnavailable', canUndo: false })
    first.controller.stop()
    second.controller.stop()
  })

  it('checks for another tab\'s newer revision before applying an undo', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()
    await second.controller.syncNow()
    // A sibling tab publishes to the shared store; this tab has not adopted it yet.
    const sibling = createProfileStore({ persistence: second.persistence, initialProfile: await baseProfile() })
    await sibling.getState().initialize()
    await sibling.getState().updateProfile('main', profile => edit(profile, next => { next.prefs.language = 'zh-CN' }, Date.now() + 2_000))
    const importBackupCollection = vi.spyOn(second.store.getState(), 'importBackupCollection')
    await second.controller.undo()
    // Refresh first, then compare: re-applying the snapshot would drop the sibling tab's edit.
    expect(importBackupCollection).not.toHaveBeenCalled()
    expect(second.store.getState().profiles.main.prefs.language).toBe('zh-CN')
    expect(readSyncStatusSnapshot()).toMatchObject({ status: 'undoUnavailable', canUndo: false })
    first.controller.stop()
    second.controller.stop()
  })

  it('signs in from the click before deleting the cloud copy while signed out', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    await w.controller.signOut()
    expect(cloud.removed).toBe(0)
    await w.controller.deleteCloud()
    // The button has no session to reuse, so the click itself starts the Google prompt.
    expect(api.connect).toHaveBeenCalledTimes(2)
    expect(cloud.removed).toBe(1)
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    w.controller.stop()
  })

  it('finishes a web Delete after the redirect instead of losing it to the page load', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    await w.controller.signOut()
    await w.controller.deleteCloud()
    // The intent rides inside the OAuth flow; shared storage never carries a replayable delete flag.
    expect(w.local.data['mnt.gdrive.deletePending']).toBeUndefined()
    expect(vi.mocked(api.connect!).mock.calls.at(-1)?.[0]).toBe('delete')
    expect(cloud.removed).toBe(0)
    w.controller.stop()

    // The page reloads and consumes the one-time intent of the redirect it returned from.
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'delete', account: async () => 'user-1' }, serialLock())
    await reloaded.syncNow()
    expect(cloud.removed).toBe(1)
    expect(w.local.data['mnt.gdrive.deletePending']).toBeUndefined()
    expect(w.local.data['mnt.sync.enabled']).toBe(false)
    expect(readSyncStatusSnapshot().status).toBe('deleted')
    // Resuming the delete must not bounce through Google a second time.
    expect(api.connect).toHaveBeenCalledTimes(1)
    reloaded.stop()
  })

  it('ignores a delete flag left in shared storage by an earlier flow', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    w.local.data['mnt.sync.enabled'] = true
    w.local.data['mnt.gdrive.deletePending'] = true
    w.local.data['mnt.gdrive.authPending'] = true
    cloud.state = stateFromProfiles([await baseProfile()], [], Date.now())
    // No redirect is waiting to be consumed in this tab, so nothing may act on the flags.
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', account: async () => 'user-1' }, serialLock())
    await reloaded.syncNow()
    expect(cloud.removed).toBe(0)
    expect(w.local.data['mnt.gdrive.deletePending']).toBeUndefined()
    expect(w.local.data['mnt.gdrive.authPending']).toBeUndefined()
    reloaded.stop()
  })

  it('finishes a web enable after the redirect, including turning sync on', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    // The enable flow returns; the shared storage has no flag, only this tab's OAuth record.
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'enable', account: async () => 'user-1' }, serialLock())
    await reloaded.syncNow()
    expect(cloud.writes).toBe(1)
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    expect(w.local.data['mnt.sync.base.v2']).toBeDefined()
    expect(readSyncStatusSnapshot()).toMatchObject({ enabled: true, status: 'synced' })
    reloaded.stop()
  })

  it('forgets a pending web Delete when the Google prompt is declined', async () => {
    const { cloud, api } = memoryCloud(async () => false)
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    await w.controller.signOut()
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(0)
    expect(vi.mocked(api.connect!).mock.calls.at(-1)?.[0]).toBe('delete')
    expect(readSyncStatusSnapshot().status).toBe('signInFailed')
    w.controller.stop()
  })

  it('keeps the sync base when the cloud delete fails', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    const state = stateFromProfiles([await baseProfile()], [], Date.now())
    w.local.data['mnt.sync.enabled'] = true
    w.local.data['mnt.sync.base.v2'] = stateToBase(state, 'user-1')
    cloud.state = state
    cloud.fail = new DriveAuthError()
    api.removeAll = vi.fn(async () => { throw new DriveAuthError() })
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'delete', account: async () => 'user-1' }, serialLock())
    await reloaded.syncNow()
    // A failed delete must not forget the agreement the person can still resume from.
    expect(api.removeAll).toHaveBeenCalledTimes(1)
    expect(w.local.data['mnt.sync.base.v2']).toEqual(stateToBase(state, 'user-1'))
    expect(w.local.data['mnt.sync.enabled']).toBe(true)
    expect(readSyncStatusSnapshot()).toMatchObject({ enabled: true, needsSignIn: true })
    reloaded.stop()
  })

  it('offers a new sign-in when the delete fails and sync was not enabled', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    const state = stateFromProfiles([await baseProfile()], [], Date.now())
    w.local.data['mnt.sync.base.v2'] = stateToBase(state, 'user-1')
    cloud.state = state
    api.removeAll = vi.fn(async () => { throw new DriveAuthError() })
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'delete', account: async () => 'user-1' }, serialLock())
    await reloaded.syncNow()
    expect(w.local.data['mnt.sync.base.v2']).toBeDefined()
    expect(readSyncStatusSnapshot()).toMatchObject({ enabled: false, status: 'signInFailed' })
    reloaded.stop()
  })

  it('signs in before deleting when sync is enabled but the session expired', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    const connects = vi.mocked(api.connect!).mock.calls.length
    cloud.fail = new DriveAuthError()
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().needsSignIn).toBe(true)
    cloud.fail = null
    const writes = cloud.writes

    await w.controller.deleteCloud()
    // An expired session means Delete has to ask Google again before removing the folder.
    expect(api.connect).toHaveBeenCalledTimes(connects + 1)
    expect(cloud.removed).toBe(1)
    expect(cloud.writes).toBe(writes)
    w.controller.stop()
  })

  it('binds Delete to the signed-in account while the first-run choice is still open and the session expired', async () => {
    const remote = await baseProfile('main', '#123456')
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([remote], [], Date.now())
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).not.toBeNull()
    // A new tab of the same device: no base yet, and the cached token is gone.
    const read = api.readState
    api.readState = async () => { throw new DriveAuthError() }
    const tab = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'popup', account: async () => 'user-1' }, serialLock())
    await tab.syncNow()
    api.readState = read
    expect(readSyncStatusSnapshot().needsSignIn).toBe(true)
    await tab.deleteCloud()
    expect(api.connect).toHaveBeenLastCalledWith('delete', 'user-1')
    w.controller.stop()
    tab.stop()
  })

  it('keeps a web Delete retry bound to the account after the first attempt returned another one', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    w.local.data['mnt.sync.enabled'] = true
    w.local.data['mnt.sync.cleanup.v2'] = true
    w.controller.stop()
    // The redirect came back with user-2; the auth layer refused it and kept the device on user-1.
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'delete', redirectError: () => new DriveAuthError(), account: async () => 'user-1' }, serialLock())
    await vi.waitFor(() => expect(readSyncStatusSnapshot().needsSignIn).toBe(true))
    expect(cloud.removed).toBe(0)
    await reloaded.deleteCloud()
    expect(api.connect).toHaveBeenLastCalledWith('delete', 'user-1')
    reloaded.stop()
  })

  it('reports unticked Drive access on a returned web Delete', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api, memoryAssets(), 'redirect')
    w.controller.stop()
    const reloaded = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect', intent: async () => 'delete', redirectError: () => new DriveScopeError(), account: async () => undefined }, serialLock())
    await reloaded.syncNow()
    expect(cloud.removed).toBe(0)
    expect(readSyncStatusSnapshot().status).toBe('driveScope')
    reloaded.stop()
  })

  it('erases the account picked in a signed-out Delete, not one another tab signed in to meanwhile', async () => {
    const { cloud, api } = memoryCloud()
    let account: string | undefined = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signOut()
    // The picker returns user-1, but another tab's sign-in switches the device to user-2 before the delete runs.
    vi.mocked(api.connect!).mockImplementationOnce(async () => { account = 'user-2'; return 'user-1' })
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(0)
    w.controller.stop()
  })

  it('binds Delete to the signed-in account after another tab resolved this tab\'s open choice', async () => {
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([await baseProfile('main', '#123456')], [], Date.now())
    const w = await world(await baseProfile(), api)
    await w.controller.signOut()
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).not.toBeNull()
    // Another tab chose first; this tab's Restore then only clears its choice.
    w.local.data['mnt.sync.base.v2'] = stateToBase(cloud.state!, 'user-1')
    await w.controller.restore()
    const remove = vi.spyOn(api, 'removeAll')
    const prompts = vi.mocked(api.connect!).mock.calls.length
    await w.controller.deleteCloud()
    // No unbound account picker: the tab still knows it shows user-1.
    expect(vi.mocked(api.connect!).mock.calls.length).toBe(prompts)
    expect(remove).toHaveBeenCalledWith('user-1')
    expect(cloud.removed).toBe(1)
    w.controller.stop()
  })

  it('binds Delete to the account a sign-in switched to, not the one this tab synced before', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    expect(w.local.data['mnt.sync.base.v2']).toMatchObject({ account: 'user-1' })
    // The person signs in again and picks user-2, whose Drive already has data: the auth layer clears the base.
    cloud.state = stateFromProfiles([await baseProfile('main', '#123456')], [], Date.now())
    vi.mocked(api.connect!).mockImplementationOnce(async () => { account = 'user-2'; delete w.local.data['mnt.sync.base.v2']; return 'user-2' })
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().choice).not.toBeNull()
    const remove = vi.spyOn(api, 'removeAll')
    await w.controller.deleteCloud()
    expect(remove).toHaveBeenCalledWith('user-2')
    w.controller.stop()
  })

  it('signs out again when a signed-out Delete fails after its sign-in', async () => {
    const { cloud, api } = memoryCloud()
    let account: string | undefined = 'user-1'
    api.disconnect = vi.fn(async () => { account = undefined })
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signOut()
    account = undefined
    vi.mocked(api.connect!).mockImplementationOnce(async () => { account = 'user-1'; return 'user-1' })
    api.removeAll = vi.fn(async () => { throw new Error('Google Drive request failed (500)') })
    await w.controller.deleteCloud()
    expect(cloud.removed).toBe(0)
    expect(account).toBeUndefined()
    expect(readSyncStatusSnapshot().enabled).toBe(false)
    w.controller.stop()
  })

  it('never rebinds Delete to an account another tab switched to while this tab still shows the old one', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    // Another tab switches the device to user-2; this tab's background sync then fails to reach Drive.
    account = 'user-2'
    delete w.local.data['mnt.sync.base.v2']
    const read = api.readState
    api.readState = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }) }
    await w.controller.syncNow()
    api.readState = read
    const remove = vi.spyOn(api, 'removeAll')
    await w.controller.deleteCloud()
    expect(remove).not.toHaveBeenCalledWith('user-2')
    expect(cloud.removed).toBe(0)
    w.controller.stop()
  })

  it('replaces a choice screen with the new account\'s choice before Delete can target that account', async () => {
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([await baseProfile('main', '#123456')], [], Date.now())
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    const first = readSyncStatusSnapshot().choice
    expect(first).not.toBeNull()
    account = 'user-2'
    // Until the new account's cloud is read, Delete stays bound to user-1, which the screen still shows.
    const read = api.readState
    api.readState = async () => { throw new Error('Google Drive request failed (500)') }
    await w.controller.syncNow()
    api.readState = read
    // The old account's choice stays on screen, consistent with where Delete is bound.
    expect(readSyncStatusSnapshot().choice).toEqual(first)
    const remove = vi.spyOn(api, 'removeAll')
    await w.controller.deleteCloud()
    expect(remove).not.toHaveBeenCalledWith('user-2')
    // Once read, user-2's choice is on screen and Delete follows it.
    syncActions.dismiss()
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).not.toBeNull()
    remove.mockClear()
    await w.controller.deleteCloud()
    expect(remove).toHaveBeenCalledWith('user-2')
    w.controller.stop()
  })

  it('keeps Delete on the shown account when a sign-in to another account cannot read its cloud', async () => {
    const { cloud, api } = memoryCloud()
    let account = 'user-1'
    const w = await world(await baseProfile(), api, memoryAssets(), 'popup', { account: async () => account })
    await w.controller.signIn()
    vi.mocked(api.connect!).mockImplementationOnce(async () => { account = 'user-2'; delete w.local.data['mnt.sync.base.v2']; return 'user-2' })
    const read = api.readState
    api.readState = async () => { throw new Error('Google Drive request failed (500)') }
    await w.controller.signIn()
    api.readState = read
    const remove = vi.spyOn(api, 'removeAll')
    await w.controller.deleteCloud()
    expect(remove).not.toHaveBeenCalledWith('user-2')
    expect(cloud.removed).toBe(0)
    w.controller.stop()
  })

  it('clears the choose prompt when another tab resolved the choice and nothing else changed', async () => {
    const { cloud, api } = memoryCloud()
    cloud.state = stateFromProfiles([await baseProfile()], [], Date.now())
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    expect(readSyncStatusSnapshot().status).toBe('choose')
    w.local.data['mnt.sync.base.v2'] = stateToBase(cloud.state!, 'user-1')
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().choice).toBeNull()
    expect(readSyncStatusSnapshot().status).not.toBe('choose')
    w.controller.stop()
  })

  it('keeps one sign-in prompt in flight while a signed-out Delete starts', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signOut()
    let release!: (connected: boolean | string) => void
    vi.mocked(api.connect!).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const deleting = w.controller.deleteCloud()
    expect(readSyncStatusSnapshot().busy).toBe(true)
    // The Sign in button must not start a second prompt while this one is pending.
    await w.controller.signIn()
    expect(api.connect).toHaveBeenCalledTimes(1)
    release('user-1')
    await deleting
    expect(cloud.removed).toBe(1)
    w.controller.stop()
  })


  it('clears the once-per-session sign-in notice after any successful Drive call', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    w.session.data['mnt.gdrive.signInNoticed'] = true
    await w.controller.deleteCloud()
    expect(w.session.data['mnt.gdrive.signInNoticed']).toBe(false)
    w.controller.stop()
  })

  it('keeps the sign-in notice until a Drive call actually succeeds', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    cloud.fail = new DriveAuthError()
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true, status: 'reauth' })
    expect(w.session.data['mnt.gdrive.signInNoticed']).toBe(true)
    cloud.fail = null

    // Nothing is pending from the first-run choice, so this task returns without touching Drive.
    await w.controller.backup()
    expect(w.session.data['mnt.gdrive.signInNoticed']).toBe(true)
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true, status: 'reauth' })
    w.controller.stop()
  })

  it('stays successful when session storage rejects the notice reset', async () => {
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    w.session.set = async () => { throw new Error('session storage unavailable') }
    await w.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#010203' }, Date.now() + 1_000))
    await w.controller.syncNow()
    expect(readSyncStatusSnapshot().status).not.toBe('error')
    expect((cloud.state?.profiles.main.sections.theme.value as { color: { accent: string } }).color.accent).toBe('#010203')
    w.controller.stop()
  })

  it('caps themes brought back by an undo at the library limit', async () => {
    const localThemes = Array.from({ length: MAX_SAVED_THEMES }, (_, index) => savedTheme(`local-${index}`))
    const remoteThemes = Array.from({ length: MAX_SAVED_THEMES }, (_, index) => savedTheme(`cloud-${index}`))
    const { cloud, api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.themes.api.write(localThemes)
    await w.controller.signIn()
    cloud.state = stateFromProfiles([await baseProfile()], remoteThemes, Date.parse('2027-01-01T00:00:00.000Z'))
    await w.controller.syncNow()
    expect(w.themes.value).toHaveLength(MAX_SAVED_THEMES)
    await w.controller.undo()
    expect(w.themes.value).toHaveLength(MAX_SAVED_THEMES)
    w.controller.stop()
  })

  it('keeps the pulled banner when the undo itself pulls newer data', async () => {
    const { api } = memoryCloud()
    const first = await world(await baseProfile(), api)
    const second = await world(await baseProfile(), api)
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, Date.now() + 1_000))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')
    expect(readSyncStatusSnapshot().status).toBe('pulled')

    // The other device moves the same section past the undo snapshot, so the undo pushes nothing but pulls.
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#445566' }, Date.now() + 60_000))
    await first.controller.syncNow()
    await second.controller.undo()
    expect(accentOf(second.store)).toBe('#445566')
    expect(readSyncStatusSnapshot().status).toBe('pulled')
    first.controller.stop()
    second.controller.stop()
  })

  it('clears the pulled banner when the undo neither pushes nor pulls', async () => {
    const { cloud, api } = memoryCloud()
    const now = () => Date.parse('2026-06-01T00:00:00.000Z')
    const first = await world(await baseProfile(), api, memoryAssets(), 'popup', { now })
    const second = await world(await baseProfile(), api, memoryAssets(), 'popup', { now })
    await first.controller.signIn()
    await second.controller.signIn()
    await second.controller.restore()

    const t1 = Date.now() + 1_000
    await first.store.getState().updateProfile('main', profile => edit(profile, next => { next.theme.color.accent = '#111111' }, t1))
    await first.controller.syncNow()
    await second.controller.syncNow()
    expect(accentOf(second.store)).toBe('#111111')
    expect(readSyncStatusSnapshot().status).toBe('pulled')

    // The cloud already holds exactly what the undo restores, at the timestamp the undo will stamp.
    cloud.state!.profiles.main.sections.theme = { at: t1 + 1, value: structuredClone((await baseProfile()).theme) }
    cloud.state!.updatedAt = new Date(t1 + 1).toISOString()

    await second.controller.undo()
    expect(accentOf(second.store)).toBe('#112233')
    expect(readSyncStatusSnapshot().status).toBeNull()
    first.controller.stop()
    second.controller.stop()
  })

  it('uses the wallpaper video limit for a referenced video asset without a video MIME type', async () => {
    const video = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: '' })
    const firstAssets = memoryAssets()
    const reference = await firstAssets.api.add(video, 30 * 1024 * 1024)
    const id = reference.slice('mnt-asset:'.length)
    const profile = await baseProfile()
    profile.background = { type: 'video', dim: 35, video: { asset: reference, poster: reference, blur: 0, grayscale: 0 } }
    const { api } = memoryCloud()
    const first = await world(profile, api, firstAssets)
    await first.controller.signIn()

    const second = await world(await baseProfile(), api)
    await second.controller.signIn()
    await second.controller.restore()
    expect(second.assets.map.has(id)).toBe(true)
    expect(second.assets.limits.every(limit => limit === 30 * 1024 * 1024)).toBe(true)
    first.controller.stop()
    second.controller.stop()
  })
})

/** Read the live module-level status snapshot through a hook outside of React rendering concerns. */
function readSyncStatusSnapshot() {
  const hook = renderHook(() => useSyncStatus())
  const value = hook.result.current
  hook.unmount()
  return value
}
