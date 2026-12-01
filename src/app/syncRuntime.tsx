import { useEffect, useSyncExternalStore } from 'react'
import type { StoreApi } from 'zustand/vanilla'
import type { ProfileStore } from '../store/profile'
import type { ProfileV2 } from '../core/schema/profile'
import { MAX_SAVED_THEMES, type SavedTheme } from '../core/themes/library'
import {
  backupState, buildLocalState, maxStateTime, mergeStates, parseSyncBase, profileFromSynced, referencedAssetIds,
  sectionsMatchProfile, stateDiffersFromLocal, stateFromProfiles, stateIsEmpty, statePreview, stateToBase,
  themesEqual, themesFromState, valueHash, videoAssetIds,
  type SyncBase, type SyncPreview, type SyncState,
} from '../core/syncState'
import { MAX_WALLPAPER_VIDEO_BYTES } from '../core/video'
import { DriveAuthError, googleDriveCloud, type DriveCloud } from '../core/gdrive'
import { syncText, type SyncMessage } from '../core/syncMessages'
import type { Language } from '../i18n'
import { appLocalArea, appSessionArea, type AsyncArea } from '../platform/appStorage'
import {
  GOOGLE_CLIENT_ID, connectGoogleDrive, createGoogleAuth, createWebGoogleAuth,
  extensionIdentity, extensionSession,
} from '../platform/googleAuth'
import { extensionStorage } from '../platform/extension'
import { assets, createAppThemeLibrary } from './useSettings'

type Themes = {
  read(): Promise<SavedTheme[]>
  write(themes: SavedTheme[]): Promise<void>
  subscribe?(listener: () => void): () => void
}
type AssetLibrary = {
  list(): Promise<{ id: string; blob: Blob }[]>
  get(reference: string): Promise<Blob | undefined>
  add(blob: Blob, limit?: number): Promise<string>
}
type Api = {
  local: AsyncArea
  cloud: DriveCloud
  session?: AsyncArea
  themes: Themes
  assets: AssetLibrary
  /** The Google account ID this device currently uses, when the auth layer can report it. */
  account?: () => Promise<string | undefined>
  /** `redirect` sign-in leaves the page; the reload continues the enable flow. */
  authMode: 'popup' | 'redirect'
  now?: () => number
}
type SyncLock = (task: () => Promise<void>) => Promise<void>

type Snapshot = {
  available: boolean
  ready: boolean
  enabled: boolean
  busy: boolean
  needsSignIn: boolean
  status: SyncMessage | null
  canUndo: boolean
  /** Non-null while this browser and Google Drive disagree about which copy is the starting point. */
  choice: SyncPreview | null
  authMode: 'popup' | 'redirect'
}

const ENABLED = 'mnt.sync.enabled'
const BASE = 'mnt.sync.base.v2'
const PROVIDER = 'mnt.sync.provider'
const AUTH_PENDING = 'mnt.gdrive.authPending'
const DELETE_PENDING = 'mnt.gdrive.deletePending'
const SIGN_IN_NOTICE = 'mnt.gdrive.signInNoticed'
const CLEANUP = 'mnt.sync.cleanup.v2'
const SYNC_LOCK = 'mnt.sync'
const OLD_KEYS = ['mnt.sync.provider', 'mnt.sync.base', 'mnt.sync.base.gdrive']

const transient = { status: null, busy: false, canUndo: false, needsSignIn: false, choice: null } satisfies Partial<Snapshot>
let snapshot: Snapshot = { available: false, ready: false, enabled: false, authMode: 'popup', ...transient }
const listeners = new Set<() => void>()
const set = (patch: Partial<Snapshot>) => { snapshot = { ...snapshot, ...patch }; listeners.forEach(fn => fn()) }
export const useSyncStatus = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => snapshot)

const browserLock: SyncLock = async task => {
  if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request(SYNC_LOCK, task)
  else await task()
}

let controller: ReturnType<typeof createSyncController> | undefined
export const syncActions = {
  signIn: () => controller?.signIn(),
  restore: () => controller?.restore(),
  backup: () => controller?.backup(),
  undo: () => controller?.undo(),
  signOut: () => controller?.signOut(),
  deleteCloud: () => controller?.deleteCloud(),
  dismiss: () => set({ status: null }),
}

type Undo = { profiles: ProfileV2[]; activeProfileId: string; themes: SavedTheme[] }

export function createSyncController(store: StoreApi<ProfileStore>, api: Api, lock: SyncLock = browserLock) {
  let stopped = false
  let base: SyncBase | null = null
  let choiceState: SyncState | null = null
  /** The cloud copy a first-run restore replaced on this device, kept for undo even after the choice clears. */
  let undoChoiceState: SyncState | null = null
  let undoSnapshot: Undo | null = null
  let undoRevision: number | null = null
  /** `choice` means the snapshot came from a first-run restore, which must be undone locally only. */
  let undoMode: 'choice' | 'merge' = 'merge'
  /** True while the controller itself writes the store, so one of its own imports is not mistaken for an external edit. */
  let applying = false
  /** True only while the current import also writes the saved-theme library. */
  let writingThemes = false
  /** A profile change arrived during an import; schedule a sync once the import settles. */
  let changeWhileApplying = false
  /** Whether the last reconcile pulled changes this device, for the undo banner decision. */
  let pulledInLastRun = false
  let enabling = false
  let queue = Promise.resolve()
  const now = api.now ?? (() => Date.now())
  const profiles = () => Object.values(store.getState().profiles)
  const stateKey = (state: SyncState) => valueHash({ profiles: state.profiles, deleted: state.deleted, themes: state.themes })
  const changedInAnotherTab = (error: unknown) => error instanceof Error && error.message === 'error.changedInAnotherTab'
  /** The base or Google account moved under an operation; never write into a folder this device never agreed with. */
  class AgreementChanged extends Error {}

  const readBase = async () => {
    const raw = (await api.local.get(BASE))[BASE]
    base = parseSyncBase(raw)
    return base
  }
  const saveBase = async (state: SyncState) => {
    base = stateToBase(state)
    await api.local.set({ [BASE]: base })
  }
  const needSignIn = async () => {
    set({ needsSignIn: true })
    // Every new tab would otherwise announce the same expired sign-in; Settings keeps showing the button.
    if (api.session) {
      try {
        if ((await api.session.get(SIGN_IN_NOTICE))[SIGN_IN_NOTICE] === true) return
        await api.session.set({ [SIGN_IN_NOTICE]: true })
      } catch { /* Session storage is best effort; the notice is also shown inline. */ }
    }
    set({ status: 'reauth' })
  }
  /** A Drive call succeeded, so the token works again; a later expiry may announce itself anew. */
  const markDriveSuccess = async () => {
    try {
      if (api.session) await api.session.set({ [SIGN_IN_NOTICE]: false })
      if (snapshot.needsSignIn) set({ needsSignIn: false })
    } catch { /* Session storage is best effort and must not turn a successful Drive call into an error. */ }
  }
  const fail = async (error: unknown, background = false) => {
    const name = error instanceof Error ? error.name : ''
    if (name === 'DriveAuthError') return needSignIn()
    if (name === 'DriveScopeError') return set({ status: 'driveScope' })
    // Offline or a slow network during a background check: the next tab visit or local edit tries again.
    if (background && (name === 'TimeoutError' || (name === 'TypeError' && typeof navigator !== 'undefined' && navigator.onLine === false))) return
    set({ status: String(error).toLowerCase().includes('quota') ? 'quota' : 'error' })
  }
  const run = (task: () => Promise<unknown>, background = false) => {
    queue = queue.then(() => lock(async () => {
      if (stopped) return
      set({ busy: true })
      try { await task() } catch (error) { if (!stopped) await fail(error, background) } finally { if (!stopped) set({ busy: false }) }
    }))
    return queue
  }

  /** Add this device's missing referenced assets to the cloud, and fetch ones other devices added. */
  const syncAssets = async (state: SyncState): Promise<boolean> => {
    const ids = referencedAssetIds(state)
    if (!ids.length) return false
    const local = new Map((await api.assets.list()).map(record => [record.id, record.blob]))
    // One listing per sync serves the presence check, the size check and the download candidates.
    const cloud = await api.cloud.listAssets()
    // A video wallpaper's stored file may lack a video MIME type, so the reference decides its limit too.
    const videos = videoAssetIds(state)
    const addAsset = (id: string, blob: Blob) => api.assets.add(blob, videos.has(id) || blob.type.startsWith('video/') ? MAX_WALLPAPER_VIDEO_BYTES : undefined)
    const fetched = new Set<string>()
    for (const id of ids) {
      const stored = cloud.get(id)
      if (!local.has(id) && stored) {
        const blob = await api.cloud.downloadAsset(id, stored.files)
        if (blob) {
          const reference = await addAsset(id, blob)
          if (reference !== `mnt-asset:${id}`) throw new Error('Asset ID mismatch')
          local.set(id, blob)
          fetched.add(id)
        }
      }
      const blob = local.get(id)
      // A cloud copy with the wrong size is truncated; uploadAsset replaces it in place. The copy just
      // downloaded already came from the cloud, so a larger listed size was a stale duplicate, not a gap.
      if (!fetched.has(id) && blob && blob.size > 0 && stored?.size !== blob.size) await api.cloud.uploadAsset(id, blob, stored?.files.map(file => file.id) ?? [])
    }
    return true
  }

  const applyCollection = async (collection: { profiles: ProfileV2[]; activeProfileId: string }, themes?: SavedTheme[]) => {
    const revision = store.getState().revision
    const library = themes ? { read: api.themes.read, write: api.themes.write, incoming: themes } : undefined
    applying = true
    writingThemes = themes !== undefined
    changeWhileApplying = false
    try {
      await store.getState().importBackupCollection(collection, library, revision)
    } catch (error) {
      // A competing tab changed the collection; let the caller re-read and retry instead of reapplying stale data.
      if (changedInAnotherTab(error)) timer.schedule()
      throw error
    } finally {
      const missed = changeWhileApplying
      applying = false
      writingThemes = false
      changeWhileApplying = false
      // A change that arrived during the import was not ours to absorb; sync it once the import settles.
      if (missed) timer.schedule()
    }
  }

  /** Apply a collection, re-reading and retrying when another tab commits first. */
  const applyWithRetry = async (collection: { profiles: ProfileV2[]; activeProfileId: string }, themes?: SavedTheme[]) => {
    for (let attempt = 0; ; attempt++) {
      try { await applyCollection(collection, themes); return } catch (error) {
        if (attempt < 2 && changedInAnotherTab(error)) { await store.getState().refresh(); continue }
        throw error
      }
    }
  }
  /** Replace this device's profiles and themes with a merged state, keeping profiles that did not change. */
  const applyState = async (state: SyncState) => {
    const current = profiles()
    const existing = new Map(current.map(profile => [profile.meta.id, profile]))
    const next: ProfileV2[] = []
    for (const [id, synced] of Object.entries(state.profiles)) {
      const local = existing.get(id)
      next.push(local && sectionsMatchProfile(synced, local) ? local : profileFromSynced(synced))
    }
    if (!next.length) throw new Error('Invalid Google Drive sync data: no profiles')
    const active = store.getState().activeProfileId
    const activeProfileId = Object.hasOwn(state.profiles, active) ? active : next[0].meta.id
    const themes = await api.themes.read()
    const incomingThemes = themesFromState(state)
    const themesChanged = !themesEqual(themes, incomingThemes)
    undoSnapshot = { profiles: structuredClone(current), activeProfileId: active, themes: structuredClone(themes) }
    undoMode = 'merge'
    if (themesChanged) await applyCollection({ profiles: next, activeProfileId }, incomingThemes)
    else await applyCollection({ profiles: next, activeProfileId })
    undoRevision = store.getState().revision
    set({ canUndo: true })
  }

  /** The base and account this device agreed with, re-read so a mid-operation switch can abort the write. */
  const agreement = async () => ({
    base: parseSyncBase((await api.local.get(BASE))[BASE]),
    account: await api.account?.(),
  })
  const verifyAgreement = async (expected: { base: SyncBase | null; account?: string }) => {
    if (valueHash(await agreement()) !== valueHash(expected)) throw new AgreementChanged()
  }

  const beginEnable = async () => {
    const cloud = await api.cloud.readState()
    await markDriveSuccess()
    const agreed = await agreement()
    const localProfiles = profiles()
    const themes = await api.themes.read()
    if (!cloud || stateIsEmpty(cloud)) {
      const state = stateFromProfiles(localProfiles, themes, now())
      // Assets first: the state document must never name a file that is not stored yet.
      await verifyAgreement(agreed)
      await syncAssets(state)
      await verifyAgreement(agreed)
      await api.cloud.writeState(state)
      await saveBase(state)
      set({ enabled: true, choice: null, status: 'synced' })
      return
    }
    choiceState = cloud
    set({ enabled: true, choice: statePreview(cloud), status: 'choose' })
  }

  const enableFromPending = async () => {
    try {
      await beginEnable()
    } catch (error) {
      await api.local.remove(AUTH_PENDING)
      await api.local.set({ [ENABLED]: false })
      set({ enabled: false })
      if (error instanceof DriveAuthError) set({ status: 'signInFailed' })
      else await fail(error)
      return
    }
    await api.local.remove(AUTH_PENDING)
  }

  /** Finish a Delete that was requested before a web sign-in redirected the page away. */
  const finishDelete = async () => {
    try {
      await api.cloud.removeAll()
      await markDriveSuccess()
      await api.cloud.disconnect?.()
      await api.local.set({ [ENABLED]: false })
      base = null; choiceState = null; undoChoiceState = null; undoSnapshot = null; undoRevision = null; undoMode = 'merge'
      set({ enabled: false, choice: null, canUndo: false, needsSignIn: false, status: 'deleted' })
    } catch (error) {
      await fail(error)
    } finally {
      // A failed or cancelled delete must not replay on every new tab.
      await api.local.remove([AUTH_PENDING, BASE, DELETE_PENDING])
    }
  }

  /** Merge and possibly write the cloud copy; returns whether this run actually pushed a new state. */
  const reconcileOnce = async (): Promise<boolean> => {
    pulledInLastRun = false
    // Another tab may have finished the choice, signed out or deleted the cloud since this one looked.
    const settings = await api.local.get([ENABLED, BASE])
    if (settings[ENABLED] !== true) {
      choiceState = null
      if (snapshot.enabled || snapshot.choice) set({ enabled: false, choice: null })
      return false
    }
    await readBase()
    if (choiceState) {
      // A saved base means another tab resolved the first-use choice; do not keep showing it here.
      if (!base) return false
      choiceState = null
      set({ choice: null })
    }
    // Adopt what other tabs committed before comparing anything.
    await store.getState().refresh()
    const remote = await api.cloud.readState()
    await markDriveSuccess()
    // A token refresh during the read can notice a different Google account and clear the base; re-read it
    // before comparing so this device never merges into an account it has no agreement with.
    await readBase()
    const agreed = await agreement()
    if (!remote) {
      // A missing cloud after a previous successful sync may be an intentional deletion.
      if (base) { set({ status: 'missing' }); return false }
      const state = stateFromProfiles(profiles(), await api.themes.read(), now())
      await verifyAgreement(agreed)
      await syncAssets(state)
      await verifyAgreement(agreed)
      await api.cloud.writeState(state)
      await saveBase(state)
      set({ status: 'synced' })
      return true
    }
    if (!base) {
      // Signed in to a different account, or a copy this device never agreed with: never merge blindly.
      choiceState = remote
      set({ choice: statePreview(remote), status: 'choose' })
      return false
    }
    const localProfiles = profiles()
    const themes = await api.themes.read()
    const merged = mergeStates(buildLocalState(localProfiles, themes, base, now()), remote)
    const changed = stateDiffersFromLocal(merged, localProfiles, themes)
    const push = stateKey(merged) !== stateKey(remote)
    pulledInLastRun = changed
    // Fetch references this device is missing even when no section changed (for example after storage eviction).
    await verifyAgreement(agreed)
    await syncAssets(merged)
    if (changed) await applyState(merged)
    // The account or another tab may have moved while assets transferred; never write across that boundary.
    await verifyAgreement(agreed)
    if (push) await api.cloud.writeState(merged)
    await saveBase(merged)
    if (changed) set({ status: 'pulled' })
    else if (push) set({ status: 'synced' })
    return push
  }

  const reconcile = async (): Promise<boolean> => {
    // Another tab's commit can win between this run's refresh and its import. Re-read and re-merge rather
    // than re-applying the collection that already lost.
    for (let attempt = 0; ; attempt++) {
      try { return await reconcileOnce() } catch (error) {
        if (attempt < 2 && (changedInAnotherTab(error) || error instanceof AgreementChanged)) continue
        throw error
      }
    }
  }

  const timer = (() => {
    let handle: ReturnType<typeof setTimeout> | undefined
    const debounce = () => {
      clearTimeout(handle)
      handle = setTimeout(() => { void run(reconcile, true) }, 2000)
    }
    return { schedule: debounce, cancel: () => clearTimeout(handle) }
  })()
  const unsubscribe = store.subscribe((state, previous) => {
    // Which profile this device shows is per-device; only profile data itself belongs in the cloud.
    if (state.profiles === previous.profiles) return
    // Do not act on the controller's own import synchronously, but remember that the store did change.
    if (applying) { changeWhileApplying = true; return }
    timer.schedule()
  })
  // Only the controller's own theme write is its own; any other library change must sync.
  const unsubscribeThemes = api.themes.subscribe?.(() => { if (!writingThemes) timer.schedule() })
  const unwatch = api.cloud.watch?.(timer.schedule)

  const start = async () => {
    // One-time cleanup of the removed browser-sync provider, also for people upgrading from 0.28.
    const cleaned = await api.local.get(CLEANUP)
    if (cleaned[CLEANUP] !== true) {
      const old = await api.local.get([ENABLED, PROVIDER])
      // 0.28 stored a provider. A browser-sync user (or one without a provider) must not be enrolled in Drive.
      if (old[ENABLED] === true && old[PROVIDER] !== 'gdrive') await api.local.set({ [ENABLED]: false })
      await api.local.remove(OLD_KEYS)
      const syncArea = extensionStorage()?.sync
      if (syncArea) {
        const values = await syncArea.get(null)
        const keys = Object.keys(values).filter(key => key === 'mnt.sync.manifest' || key.startsWith('mnt.sync.chunk.') || key === 'mnt.sync.base')
        if (keys.length && syncArea.remove) await syncArea.remove(keys)
      }
      await api.local.set({ [CLEANUP]: true })
    }
    const values = await api.local.get([ENABLED, AUTH_PENDING, DELETE_PENDING])
    const pending = values[AUTH_PENDING] === true
    const deletePending = values[DELETE_PENDING] === true
    const enabled = values[ENABLED] === true
    set({ available: true, ready: true, enabled: enabled || pending || deletePending })
    // A click-time sign-in already owns the cloud read and the choice; do not race it from startup.
    if (enabling) return
    if (deletePending) await finishDelete()
    else if (pending) await enableFromPending()
    else if (enabled) await reconcile()
  }
  void run(start, true)

  return {
    signIn: async () => {
      if (enabling) return
      enabling = true
      let wasEnabled = false
      try {
        set({ status: null })
        const redirect = api.authMode === 'redirect'
        // Firefox ends the user gesture at the first await, so a popup permission prompt must start now.
        let connectError: unknown
        const connecting = redirect ? null : (api.cloud.connect?.() ?? Promise.resolve(true)).catch(error => { connectError = error; return false })
        const values = await api.local.get([ENABLED, BASE])
        wasEnabled = values[ENABLED] === true
        // Coming back after an expired token is a resume: the existing base already names the copy to merge.
        const resuming = values[BASE] !== undefined
        if (redirect) {
          // The page is about to unload, so the pending state has to be stored before the redirect starts.
          await api.local.set({ [ENABLED]: true, ...(resuming ? {} : { [AUTH_PENDING]: true }) })
          if (resuming) await api.local.remove(AUTH_PENDING)
          const started = await (api.cloud.connect?.() ?? Promise.resolve(true))
          if (!started && !wasEnabled) {
            await api.local.remove(AUTH_PENDING)
            await api.local.set({ [ENABLED]: false })
            set({ enabled: false, status: 'signInFailed' })
          }
          return
        }
        const connected = await connecting!
        if (connectError) throw connectError
        if (!connected) {
          await api.local.remove(AUTH_PENDING)
          // Declining the prompt must not turn off sync that was already working.
          if (!wasEnabled) await api.local.set({ [ENABLED]: false })
          set({ enabled: wasEnabled, status: 'signInFailed' })
          return
        }
        // Only store "enabled" once Google actually granted access.
        await api.local.set({ [ENABLED]: true })
        await run(async () => {
          if (resuming) await reconcile()
          else await beginEnable()
          await api.local.remove(AUTH_PENDING)
          set({ needsSignIn: false })
        })
      } catch (error) {
        await api.local.remove(AUTH_PENDING)
        if (!wasEnabled) {
          await api.local.set({ [ENABLED]: false })
          set({ enabled: false })
        }
        await fail(error)
      } finally {
        enabling = false
      }
    },
    restore: () => run(async () => {
      if (!choiceState) return
      const settings = await api.local.get([ENABLED, BASE])
      if (settings[ENABLED] !== true || settings[BASE] !== undefined) {
        // Another tab resolved the choice (or signed out) after this one read the copy.
        choiceState = null
        set(settings[ENABLED] === true ? { choice: null, status: null } : { enabled: false, choice: null, status: 'off' })
        return
      }
      const agreed = await agreement()
      const state = choiceState
      // A queued edit from another tab must be part of the undo snapshot.
      await store.getState().refresh()
      await verifyAgreement(agreed)
      if (await syncAssets(state)) await markDriveSuccess()
      await verifyAgreement(agreed)
      await applyState(state)
      await saveBase(state)
      // Keep the remote copy for undo even after the choice screen is gone.
      undoChoiceState = state
      // The choice is resolved; a later account or base change must ask again, not reuse this copy.
      choiceState = null
      undoMode = 'choice'
      set({ choice: null, status: 'pulled' })
    }),
    backup: () => run(async () => {
      if (!choiceState) return
      const settings = await api.local.get([ENABLED, BASE])
      if (settings[ENABLED] !== true || settings[BASE] !== undefined) {
        // Another tab resolved the choice (or signed out) after this one read the copy.
        choiceState = null
        set(settings[ENABLED] === true ? { choice: null, status: null } : { enabled: false, choice: null, status: 'off' })
        return
      }
      const agreed = await agreement()
      await store.getState().refresh()
      const remote = await api.cloud.readState()
      await markDriveSuccess()
      const floor = Math.max(now(), (remote ? maxStateTime(remote) : 0) + 1)
      const state = backupState(profiles(), await api.themes.read(), remote, floor)
      await verifyAgreement(agreed)
      await syncAssets(state)
      await verifyAgreement(agreed)
      await api.cloud.writeState(state)
      await saveBase(state)
      choiceState = null
      undoChoiceState = null
      undoSnapshot = null
      undoRevision = null
      undoMode = 'merge'
      set({ choice: null, canUndo: false, status: 'synced' })
    }),
    undo: () => run(async () => {
      if (!undoSnapshot || !snapshot.enabled) return
      if (store.getState().revision !== undoRevision) {
        undoSnapshot = null
        set({ canUndo: false, status: 'undoUnavailable' })
        return
      }
      const saved = undoSnapshot
      undoSnapshot = null
      set({ canUndo: false })
      if (undoMode === 'choice') {
        // The first-run restore never agreed with the cloud: undo is local, keeps the cloud intact and
        // returns to the restore/backup choice. Pushing tombstones here would delete the other device's data.
        const remote = undoChoiceState
        undoChoiceState = null
        await applyWithRetry({ profiles: structuredClone(saved.profiles), activeProfileId: saved.activeProfileId }, structuredClone(saved.themes))
        await api.local.remove(BASE)
        base = null
        undoMode = 'merge'
        choiceState = remote
        set({ choice: remote ? statePreview(remote) : null, status: remote ? 'choose' : 'off' })
        return
      }
      // Only undo what this device pulled: profiles other devices added since the snapshot stay untouched.
      const byId = new Map(profiles().map(profile => [profile.meta.id, profile]))
      const agreedAt = base ? Math.max(0,
        ...Object.values(base.profiles).flatMap(sections => Object.values(sections).map(entry => entry.at)),
        ...Object.values(base.deleted),
        ...Object.values(base.themes.items).map(item => item.at),
        ...Object.values(base.themes.deleted),
      ) : 0
      const updatedAt = new Date(Math.max(now(), agreedAt + 1)).toISOString()
      for (const profile of saved.profiles) byId.set(profile.meta.id, { ...structuredClone(profile), meta: { ...profile.meta, updatedAt } })
      const restored = [...byId.values()]
      const activeProfileId = byId.has(saved.activeProfileId) ? saved.activeProfileId : restored[0].meta.id
      const themes = new Map((await api.themes.read()).map(theme => [theme.id, theme]))
      for (const theme of saved.themes) themes.set(theme.id, structuredClone(theme))
      // Restoring two full libraries must not exceed what the app can read back; keep the newest.
      const restoredThemes = [...themes.values()]
        .sort((left, right) => (right.savedAt < left.savedAt ? -1 : right.savedAt > left.savedAt ? 1 : 0) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
        .slice(0, MAX_SAVED_THEMES)
      await applyWithRetry({ profiles: restored, activeProfileId }, restoredThemes)
      // Report success only when the restored values actually reached Drive.
      const pushed = await reconcile()
      if (pushed) set({ status: 'undone' })
      // Clear an earlier pull's banner only when this undo neither pushed nor pulled anything.
      else if (!pulledInLastRun && snapshot.status === 'pulled') set({ status: null })
    }),
    signOut: () => run(async () => {
      await api.local.set({ [ENABLED]: false })
      await api.local.remove([AUTH_PENDING, BASE])
      await api.cloud.disconnect?.()
      base = null; choiceState = null; undoChoiceState = null; undoSnapshot = null; undoRevision = null; undoMode = 'merge'
      set({ enabled: false, choice: null, canUndo: false, needsSignIn: false, status: 'off' })
    }),
    deleteCloud: async () => {
      const needsSignIn = !snapshot.enabled || snapshot.needsSignIn
      if (needsSignIn) {
        // One sign-in prompt at a time, shared with the Sign in button.
        if (enabling) return
        enabling = true
        try {
          set({ status: null, busy: true })
          if (stopped) return
          if (api.authMode === 'redirect') {
            // The page leaves for Google; start() finishes the delete when it comes back.
            await api.local.set({ [DELETE_PENDING]: true })
            if (stopped) { await api.local.remove(DELETE_PENDING); return }
            const connected = await (api.cloud.connect?.() ?? Promise.resolve(true))
            if (!connected) {
              await api.local.remove(DELETE_PENDING)
              if (!stopped) set({ status: 'signInFailed' })
            }
            return
          }
          // A popup prompt must start inside this click, before any other await.
          const connected = await (api.cloud.connect?.() ?? Promise.resolve(true))
          if (stopped) return
          if (!connected) { set({ status: 'signInFailed' }); return }
        } catch (error) {
          if (api.authMode === 'redirect') await api.local.remove(DELETE_PENDING)
          if (!stopped) await fail(error)
          return
        } finally {
          enabling = false
          if (!stopped) set({ busy: false })
        }
      }
      await run(async () => {
        await api.cloud.removeAll()
        await markDriveSuccess()
        await api.cloud.disconnect?.()
        await api.local.set({ [ENABLED]: false })
        await api.local.remove([AUTH_PENDING, DELETE_PENDING, BASE])
        base = null; choiceState = null; undoChoiceState = null; undoSnapshot = null; undoRevision = null; undoMode = 'merge'
        set({ enabled: false, choice: null, canUndo: false, needsSignIn: false, status: 'deleted' })
      })
    },
    /** Re-check the cloud now; the UI debounces this after edits. */
    syncNow: () => run(reconcile),
    stop: () => { stopped = true; timer.cancel(); unsubscribe(); unsubscribeThemes?.(); unwatch?.() },
  }
}

function driveApi(): Api | null {
  if (!GOOGLE_CLIENT_ID) return null
  const local = appLocalArea()
  const session = appSessionArea()
  if (!local) return null
  const identity = extensionIdentity()
  if (identity) {
    const auth = createGoogleAuth(identity, extensionSession(), { local, onAccountChange: () => local.remove(BASE) })
    return {
      local,
      session,
      authMode: 'popup',
      account: () => auth.account(),
      cloud: googleDriveCloud(auth, { connect: () => connectGoogleDrive(auth), disconnect: () => auth.signOut(), events: { document, window } }),
      themes: createAppThemeLibrary(),
      assets,
    }
  }
  if (typeof window === 'undefined') return null
  const web = createWebGoogleAuth({ local, session, onAccountChange: () => local.remove(BASE) })
  return {
    local,
    session,
    authMode: web.mode,
    account: () => web.account(),
    cloud: googleDriveCloud(web, { connect: () => web.signIn().then(() => true), disconnect: () => web.signOut(), events: { document, window } }),
    themes: createAppThemeLibrary(),
    assets,
  }
}

export function SyncRuntime({ store }: { store: StoreApi<ProfileStore> }) {
  useEffect(() => {
    const api = driveApi()
    if (!api) { set({ available: false, ready: true }); return }
    controller?.stop()
    set({ ...transient, ready: false, enabled: false, available: true, authMode: api.authMode })
    controller = createSyncController(store, api)
    return () => { controller?.stop(); controller = undefined }
  }, [store])
  return null
}

export function SyncApp({ store, language }: { store: StoreApi<ProfileStore>; language: Language }) {
  const state = useSyncStatus()
  const text = (key: SyncMessage) => syncText(language, key)
  const status = state.status
  return <>
    <SyncRuntime store={store} />
    {(status || state.canUndo) && <div className="mnt-banner" role="status">
      <span>{text(status ?? 'pulled')}</span>
      {status === 'reauth' && <button type="button" disabled={state.busy} onClick={() => void syncActions.signIn()}>{text('signIn')}</button>}
      {state.canUndo && <button type="button" disabled={state.busy} onClick={() => void syncActions.undo()}>{text('undo')}</button>}
      <button type="button" onClick={syncActions.dismiss} aria-label={text('dismiss')}>×</button>
    </div>}
  </>
}
