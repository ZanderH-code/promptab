import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DriveAuthError, type DriveCloud } from '../core/gdrive'
import type { ProfileV2 } from '../core/schema/profile'
import { stateFromProfiles, type SyncState } from '../core/syncState'
import type { SavedTheme } from '../core/themes/library'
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

function memoryCloud(connect: () => Promise<boolean> = async () => true) {
  const cloud = {
    state: null as SyncState | null,
    assets: new Map<string, Blob>(),
    uploads: [] as string[],
    downloads: [] as string[],
    writes: 0,
    removed: 0,
    fail: null as Error | null,
  }
  const api: DriveCloud = {
    async readState() { if (cloud.fail) throw cloud.fail; return cloud.state ? structuredClone(cloud.state) : null },
    async writeState(state) { if (cloud.fail) throw cloud.fail; cloud.writes++; cloud.state = structuredClone(state) },
    async listAssets() { if (cloud.fail) throw cloud.fail; return new Set(cloud.assets.keys()) },
    async uploadAsset(id, blob) { if (cloud.fail) throw cloud.fail; if (cloud.assets.has(id)) return; cloud.uploads.push(id); cloud.assets.set(id, blob) },
    async downloadAsset(id) { if (cloud.fail) throw cloud.fail; cloud.downloads.push(id); return cloud.assets.get(id) },
    async removeAll() { cloud.removed++; cloud.state = null; cloud.assets.clear() },
    connect: vi.fn(connect),
    disconnect: vi.fn(async () => {}),
  }
  return { cloud, api }
}

function memoryAssets(initial: Record<string, Blob> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    api: {
      async list() { return [...map].map(([id, blob]) => ({ id, blob })) },
      async get(reference: string) { return map.get(reference.slice('mnt-asset:'.length)) },
      async add(blob: Blob) {
        const digest = await crypto.subtle.digest('SHA-256', await blobBytes(blob) as BufferSource)
        const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        map.set(id, blob)
        return `mnt-asset:${id}`
      },
    },
  }
}

const baseProfile = async (id = 'main', accent = '#112233'): Promise<ProfileV2> => {
  // defaultProfile caches its result, so every device fixture must start from its own copy.
  const profile = structuredClone(await defaultProfile('en'))
  profile.meta = { ...profile.meta, id, name: id, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  profile.theme.color = { ...profile.theme.color, accent }
  return profile
}

async function world(profile: ProfileV2, cloud: DriveCloud, assets = memoryAssets()) {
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
  const themes = { value: [] as SavedTheme[], api: { read: async () => structuredClone(themes.value), write: async (value: SavedTheme[]) => { themes.value = structuredClone(value) } } }
  let tail = Promise.resolve()
  const lock = (task: () => Promise<void>) => { const result = tail.then(task); tail = result.catch(() => {}); return result }
  const controller = createSyncController(store, { local, cloud, session, themes: themes.api, assets: assets.api, authMode: 'popup' }, lock)
  return { store, local, session, themes, controller, assets }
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

    const next = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'popup' }, () => Promise.resolve())
    await next.syncNow()
    expect(readSyncStatusSnapshot()).toMatchObject({ needsSignIn: true, status: null })
    next.stop()
  })

  it('resumes after a web re-sign-in instead of asking which copy to keep', async () => {
    const { api } = memoryCloud()
    const w = await world(await baseProfile(), api)
    await w.controller.signIn()
    w.controller.stop()
    const resumed = createSyncController(w.store, { local: w.local, cloud: api, session: w.session, themes: w.themes.api, assets: w.assets.api, authMode: 'redirect' }, () => Promise.resolve())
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
})

/** Read the live module-level status snapshot through a hook outside of React rendering concerns. */
function readSyncStatusSnapshot() {
  const hook = renderHook(() => useSyncStatus())
  const value = hook.result.current
  hook.unmount()
  return value
}
