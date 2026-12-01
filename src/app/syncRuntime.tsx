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
import type { SignInIntent } from '../platform/webFlow'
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
  /** The one-time intent of the redirect this tab just returned from, if it still matches its OAuth flow. */
  intent?: () => Promise<SignInIntent | undefined>
  /** Why that redirect was rejected (wrong account, Drive access unticked), reported once. */
  redirectError?: () => unknown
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
  /** The Google account the current choice came from; a choice is never resolved under another account. */
  let choiceAccount: string | undefined
  /** The cloud copy a first-run restore replaced on this device, kept for undo even after the choice clears. */
  let undoChoiceState: SyncState | null = null
  let undoChoiceAccount: string | undefined
  let undoSnapshot: Undo | null = null
  /** The Google account a merge-mode undo snapshot was pulled from; undo never pushes it into another one. */
  let undoAccount: string | undefined
  let undoRevision: number | null = null
  /** `choice` means the snapshot came from a first-run restore, which must be undone locally only. */
  let undoMode: 'choice' | 'merge' = 'merge'
  /** True while the controller itself writes the store, so one of its own imports is not mistaken for an external edit. */
  let applying = false
  /** True only while the controller itself calls the saved-theme `write`, not for the whole import. */
  let writingThemes = false
  /** A profile change that was not this import's own commit arrived while applying; sync it after the import. */
  let changeWhileApplying = false
  /** The import's own single revision commit has been seen, so a later change is external. */
  let importCommitted = false
  /** Whether the last reconcile pulled changes this device, for the undo banner decision. */
  let pulledInLastRun = false
  let enabling = false
  /**
   * The one Google account this tab shows. It moves only when this tab commits to an account: startup, its own
   * sign-in, a saved agreement, or a choice it puts on screen. Reading the device account (which another tab may
   * have switched) never moves it, so Delete, which binds to it alone, erases only what this tab displays.
   */
  let shownAccount: string | undefined
  /** Put a first-run choice from `account`'s cloud on screen; the choice, its account and Delete move together. */
  const showChoice = (state: SyncState, account: string | undefined) => {
    choiceState = state
    choiceAccount = account
    shownAccount = account
    set({ choice: statePreview(state), status: 'choose' })
  }
  /** Take a first-run choice off screen, together with its prompt. */
  const clearChoice = () => {
    choiceState = null
    choiceAccount = undefined
    set(snapshot.status === 'choose' ? { choice: null, status: null } : { choice: null })
  }
  let queue = Promise.resolve()
  const now = api.now ?? (() => Date.now())
  const profiles = () => Object.values(store.getState().profiles)
  const stateKey = (state: SyncState) => valueHash({ profiles: state.profiles, deleted: state.deleted, themes: state.themes })
  const changedInAnotherTab = (error: unknown) => error instanceof Error && error.message === 'error.changedInAnotherTab'
  /** The base or Google account moved under an operation; never write into a folder this device never agreed with. */
  class AgreementChanged extends Error {}

  /** Rule A, strictly: this device must be signed in to exactly `expected` now. No account, or no expectation, never matches. */
  const assertAccount = async (expected: string | undefined) => {
    if (!expected || (await api.account?.()) !== expected) throw new DriveAuthError()
  }
  /** Throw unless this base belongs to the Google account this device is signed in to. A base from before accounts were recorded has none. */
  const assertBaseAccount = async (value: SyncBase | null) => {
    if (value?.account) await assertAccount(value.account)
  }
  const readBase = async () => {
    const value = parseSyncBase((await api.local.get(BASE))[BASE])
    await assertBaseAccount(value)
    base = value
    return base
  }
  const saveBase = async (state: SyncState, account: string | undefined) => {
    base = stateToBase(state, account)
    await api.local.set({ [BASE]: base })
    shownAccount = account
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
    // The in-memory state is what the UI reads; storage is a best-effort cross-tab hint and cannot veto it.
    if (snapshot.needsSignIn) set({ needsSignIn: false })
    // A lingering "sign in again" banner would offer an account picker for a session that works again.
    if (snapshot.status === 'reauth') set({ status: null })
    try { if (api.session) await api.session.set({ [SIGN_IN_NOTICE]: false }) } catch { /* Session storage is best effort. */ }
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
    // Only the controller's own theme write is its own; a change made during the rest of the import must sync.
    const write = async (value: SavedTheme[]) => {
      writingThemes = true
      try { await api.themes.write(value) } finally { writingThemes = false }
    }
    const library = themes ? { read: api.themes.read, write, incoming: themes } : undefined
    applying = true
    importCommitted = false
    changeWhileApplying = false
    try {
      await store.getState().importBackupCollection(collection, library, revision)
    } catch (error) {
      // The caller re-reads and retries; without that, the next debounced sync adopts the other tab.
      if (changedInAnotherTab(error)) timer.schedule()
      throw error
    } finally {
      const missed = changeWhileApplying
      applying = false
      writingThemes = false
      changeWhileApplying = false
      // A change that was not this import's own commit arrived during it; sync it once the import settles.
      if (missed) timer.schedule()
    }
  }
  /** Replace this device's profiles and themes with a merged state from `account`'s cloud, keeping profiles that did not change. */
  const applyState = async (state: SyncState, account: string | undefined) => {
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
    undoAccount = account
    if (themesChanged) await applyCollection({ profiles: next, activeProfileId }, incomingThemes)
    else await applyCollection({ profiles: next, activeProfileId })
    undoRevision = store.getState().revision
    set({ canUndo: true })
  }

  /** Drop everything this tab knew about an account once it signs out or its cloud copy is deleted. */
  const forget = () => {
    base = null; choiceState = null; choiceAccount = undefined; undoChoiceState = null; undoChoiceAccount = undefined
    undoSnapshot = null; undoAccount = undefined; undoRevision = null; undoMode = 'merge'
    shownAccount = undefined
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
    // No base is stored (this tab's own first sign-in or switch to another account): drop the old account's state.
    base = null
    choiceState = null
    choiceAccount = undefined
    if (snapshot.choice) set({ choice: null })
    // shownAccount moves only once this account's cloud was read (saveBase or showChoice below). If the read
    // fails, Delete stays bound to what this tab showed before and fails closed into a sign-in prompt.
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
      await saveBase(state, agreed.account)
      set({ enabled: true, choice: null, status: 'synced' })
      return
    }
    set({ enabled: true })
    showChoice(cloud, agreed.account)
  }

  /** Finish the enable that a web sign-in redirected away from; its intent lives in that OAuth flow only. */
  const enableFromPending = async () => {
    try {
      const settings = await api.local.get(BASE)
      if (settings[BASE] !== undefined) {
        // Another tab already enabled this device while the page was at Google; resume merging instead.
        await api.local.set({ [ENABLED]: true })
        await reconcile()
        return
      }
      await beginEnable()
      // Only a completed cloud read may turn sync on permanently.
      await api.local.set({ [ENABLED]: true })
    } catch (error) {
      await api.local.set({ [ENABLED]: false })
      set({ enabled: false })
      if (error instanceof DriveAuthError) set({ status: 'signInFailed' })
      else await fail(error)
    }
  }

  /** Erase `account`'s cloud copy, every Drive request bound to that account, then forget this device's agreement. */
  const removeCloud = async (account: string | undefined) => {
    await assertAccount(account)
    await api.cloud.removeAll(account!)
    await markDriveSuccess()
    await api.local.set({ [ENABLED]: false })
    // Only a completed delete may forget what this device last agreed with.
    await api.local.remove([AUTH_PENDING, BASE])
    try { await api.cloud.disconnect?.() } catch { /* The token is already unusable; nothing to keep. */ }
    forget()
    set({ enabled: false, choice: null, canUndo: false, needsSignIn: false, status: 'deleted' })
  }

  /**
   * A Delete started while signed out signs in only to erase; if the erase failed, do not leave that account
   * and its token behind on a device that shows itself signed out. Another tab's sign-in is never touched.
   */
  const dropSignedOutGrant = async (account: string | undefined) => {
    try {
      if (!account || (await api.local.get(ENABLED))[ENABLED] === true || (await api.account?.()) !== account) return
      await api.cloud.disconnect?.()
      shownAccount = undefined
    } catch { /* Best effort: the device already shows itself signed out. */ }
  }

  /** Finish a Delete that the OAuth flow this tab returned from requested. */
  const finishDelete = async () => {
    let target: string | undefined
    try {
      // A rejected redirect (another account, Drive access unticked) reports its own reason instead of a generic one.
      const rejected = api.redirectError?.()
      if (rejected) throw rejected
      // The flow refused any account other than the one Delete was clicked for, so the account it returned is the target.
      target = await api.account?.()
      await removeCloud(target)
    } catch (error) {
      await dropSignedOutGrant(target)
      // Keep the base and report the enabled state that is actually stored.
      const enabled = (await api.local.get(ENABLED))[ENABLED] === true
      set({ enabled })
      if (error instanceof DriveAuthError && !enabled) set({ status: 'signInFailed' })
      else await fail(error)
    }
  }

  /** Merge and possibly write the cloud copy; returns whether this run actually pushed a new state. */
  const reconcileOnce = async (): Promise<boolean> => {
    pulledInLastRun = false
    // Another tab may have finished the choice, signed out or deleted the cloud since this one looked.
    const settings = await api.local.get([ENABLED, BASE])
    if (settings[ENABLED] !== true) {
      choiceState = null
      choiceAccount = undefined
      if (snapshot.enabled || snapshot.choice) set({ enabled: false, choice: null })
      return false
    }
    await readBase()
    if (choiceState) {
      // With no base, keep the choice while it still belongs to the device's account. If the account changed,
      // keep it on screen until the new account's cloud is read below; a failed read leaves this tab consistent.
      if (!base && (await api.account?.()) === choiceAccount) return false
      // A saved base means another tab resolved the first-use choice; do not keep showing it here.
      if (base) clearChoice()
    }
    // Adopt what other tabs committed before comparing anything.
    await store.getState().refresh()
    const remote = await api.cloud.readState()
    await markDriveSuccess()
    // A token refresh during the read can notice a different Google account and clear the base; re-read it
    // before comparing so this device never merges into an account it has no agreement with.
    await readBase()
    const agreed = await agreement()
    if (base && choiceState) clearChoice()
    if (!remote) {
      // A missing cloud after a previous successful sync may be an intentional deletion.
      if (base) { shownAccount = agreed.account; set({ status: 'missing' }); return false }
      const state = stateFromProfiles(profiles(), await api.themes.read(), now())
      await verifyAgreement(agreed)
      await syncAssets(state)
      await verifyAgreement(agreed)
      await api.cloud.writeState(state)
      await saveBase(state, agreed.account)
      if (choiceState) clearChoice()
      set({ status: 'synced' })
      return true
    }
    if (!base) {
      // Signed in to a different account, or a copy this device never agreed with: never merge blindly.
      showChoice(remote, agreed.account)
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
    if (changed) await applyState(merged, agreed.account)
    // The account or another tab may have moved while assets transferred; never write across that boundary.
    await verifyAgreement(agreed)
    if (push) await api.cloud.writeState(merged)
    await saveBase(merged, agreed.account)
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
    // The import publishes exactly one revision; anything after that while still applying is external.
    if (applying) {
      if (!importCommitted) importCommitted = true
      else changeWhileApplying = true
      return
    }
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
    const enabled = values[ENABLED] === true
    // Flags from earlier builds were not tied to an OAuth flow; drop them instead of acting on them.
    if (values[AUTH_PENDING] === true || values[DELETE_PENDING] === true) await api.local.remove([AUTH_PENDING, DELETE_PENDING])
    // Only a flow that this tab is returning from may trigger enable or delete, never a cached token.
    const intent = await api.intent?.()
    // Read after the redirect is consumed: a refused pick leaves the account this device was using.
    shownAccount = await api.account?.()
    set({ available: true, ready: true, enabled: enabled || intent !== undefined })
    // A click-time sign-in already owns the cloud read and the choice; do not race it from startup.
    if (enabling) return
    if (intent === 'delete') await finishDelete()
    else if (intent === 'enable') await enableFromPending()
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
        const values = await api.local.get([ENABLED])
        wasEnabled = values[ENABLED] === true
        if (redirect) {
          // The one-time intent travels inside the OAuth flow, so a stale flag or another tab cannot replay it.
          const started = await (api.cloud.connect?.(wasEnabled ? undefined : 'enable') ?? Promise.resolve(true))
          if (!started && !wasEnabled) {
            await api.local.set({ [ENABLED]: false })
            set({ enabled: false, status: 'signInFailed' })
          }
          return
        }
        const connected = await connecting!
        if (connectError) throw connectError
        if (!connected) {
          // Declining the prompt must not turn off sync that was already working.
          if (!wasEnabled) await api.local.set({ [ENABLED]: false })
          set({ enabled: wasEnabled, status: 'signInFailed' })
          return
        }
        // Only store "enabled" once Google actually granted access.
        await api.local.set({ [ENABLED]: true })
        await run(async () => {
          // Re-read after the prompt: another tab may have resolved or cleared the base while it was open.
          const settings = await api.local.get(BASE)
          if (settings[BASE] !== undefined) await reconcile()
          else await beginEnable()
          set({ needsSignIn: false })
        })
      } catch (error) {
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
        choiceAccount = undefined
        set(settings[ENABLED] === true ? { choice: null, status: null } : { enabled: false, choice: null, status: 'off' })
        return
      }
      // A choice read under one Google account is never resolved under another.
      await assertAccount(choiceAccount)
      const agreed = await agreement()
      const state = choiceState
      // A queued edit from another tab must be part of the undo snapshot.
      await store.getState().refresh()
      await verifyAgreement(agreed)
      if (await syncAssets(state)) await markDriveSuccess()
      await verifyAgreement(agreed)
      await applyState(state, agreed.account)
      await verifyAgreement(agreed)
      await saveBase(state, agreed.account)
      // Keep the remote copy for undo even after the choice screen is gone.
      undoChoiceState = state
      undoChoiceAccount = agreed.account
      // The choice is resolved; a later account or base change must ask again, not reuse this copy.
      choiceState = null
      choiceAccount = undefined
      undoMode = 'choice'
      set({ choice: null, status: 'pulled' })
    }),
    backup: () => run(async () => {
      if (!choiceState) return
      const settings = await api.local.get([ENABLED, BASE])
      if (settings[ENABLED] !== true || settings[BASE] !== undefined) {
        // Another tab resolved the choice (or signed out) after this one read the copy.
        choiceState = null
        choiceAccount = undefined
        set(settings[ENABLED] === true ? { choice: null, status: null } : { enabled: false, choice: null, status: 'off' })
        return
      }
      await assertAccount(choiceAccount)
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
      await saveBase(state, agreed.account)
      choiceState = null
      choiceAccount = undefined
      undoChoiceState = null
      undoChoiceAccount = undefined
      undoSnapshot = null
      undoAccount = undefined
      undoRevision = null
      undoMode = 'merge'
      set({ choice: null, canUndo: false, status: 'synced' })
    }),
    undo: () => run(async () => {
      if (!undoSnapshot) return
      // Read what is stored, not this tab's last view: another tab may have signed out or deleted the cloud.
      if ((await api.local.get(ENABLED))[ENABLED] !== true) {
        forget()
        set({ enabled: false, choice: null, canUndo: false, status: 'undoUnavailable' })
        return
      }
      // Adopt another tab's commits before deciding whether this snapshot still applies: re-applying it over
      // newer local edits would silently undo work this device never saw.
      await store.getState().refresh()
      if (store.getState().revision !== undoRevision) {
        undoSnapshot = null
        set({ canUndo: false, status: 'undoUnavailable' })
        return
      }
      const saved = undoSnapshot
      const pulledFrom = undoAccount
      undoSnapshot = null
      undoAccount = undefined
      set({ canUndo: false })
      if (undoMode === 'choice') {
        // The first-run restore never agreed with the cloud: undo is local, keeps the cloud intact and
        // returns to the restore/backup choice. Pushing tombstones here would delete the other device's data.
        const remote = undoChoiceState
        const expected = undoChoiceAccount
        undoChoiceState = null
        undoChoiceAccount = undefined
        await assertAccount(expected)
        try {
          await applyCollection({ profiles: structuredClone(saved.profiles), activeProfileId: saved.activeProfileId }, structuredClone(saved.themes))
        } catch (error) {
          // A commit from another tab won; do not re-apply over it.
          if (changedInAnotherTab(error)) { set({ status: 'undoUnavailable' }); return }
          throw error
        }
        await api.local.remove(BASE)
        base = null
        undoMode = 'merge'
        if (remote) showChoice(remote, expected)
        else { choiceState = null; choiceAccount = undefined; set({ choice: null, status: 'off' }) }
        return
      }
      // The snapshot is what this device held before a pull from one account; never push it into another.
      await assertAccount(pulledFrom)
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
      try {
        await applyCollection({ profiles: restored, activeProfileId }, restoredThemes)
      } catch (error) {
        if (changedInAnotherTab(error)) { set({ status: 'undoUnavailable' }); return }
        throw error
      }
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
      forget()
      set({ enabled: false, choice: null, canUndo: false, needsSignIn: false, status: 'off' })
    }),
    deleteCloud: async () => {
      // The account this tab showed when the person clicked Delete, read synchronously so a popup can still open.
      // Only that account's Drive may be erased; another tab switching or signing out meanwhile aborts the delete.
      const shown = snapshot.enabled ? shownAccount : undefined
      let target = shown
      const needsSignIn = !shown || snapshot.needsSignIn
      if (needsSignIn) {
        // One sign-in prompt at a time, shared with the Sign in button.
        if (enabling) return
        enabling = true
        try {
          if (stopped) return
          set({ status: null, busy: true })
          // A known account rides inside the sign-in: picking another one fails instead of switching this device.
          if (api.authMode === 'redirect') {
            // The page leaves for Google; the intent travels inside that flow and start() finishes the delete.
            const connected = await (api.cloud.connect?.('delete', shown) ?? Promise.resolve(true))
            if (!connected && !stopped) set({ status: 'signInFailed' })
            return
          }
          // A popup prompt must start inside this click, before any other await.
          const connected = await (api.cloud.connect?.('delete', shown) ?? Promise.resolve(true))
          if (stopped) return
          if (!connected) { set({ status: 'signInFailed' }); return }
          // Signed out before: the account the person just picked is the one they chose to erase. It comes from
          // the sign-in itself, never from shared storage another tab's sign-in may have changed since.
          target ??= typeof connected === 'string' ? connected : undefined
        } catch (error) {
          if (!stopped) await fail(error)
          return
        } finally {
          enabling = false
          if (!stopped) set({ busy: false })
        }
      }
      await run(async () => {
        if (!needsSignIn && (await api.local.get(ENABLED))[ENABLED] !== true) {
          // Another tab signed out or deleted the cloud copy since this tab showed the account.
          forget()
          set({ enabled: false, choice: null, canUndo: false, status: 'off' })
          return
        }
        try { await removeCloud(target) } catch (error) {
          await dropSignedOutGrant(target)
          throw error
        }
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
      cloud: googleDriveCloud(auth, { connect: (_intent, account) => connectGoogleDrive(auth, account), disconnect: () => auth.signOut(), events: { document, window } }),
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
    intent: () => web.intent?.() ?? Promise.resolve(undefined),
    redirectError: () => web.redirectError?.(),
    cloud: googleDriveCloud(web, { connect: (intent, account) => web.signIn(intent, account).then(() => true), disconnect: () => web.signOut(), events: { document, window } }),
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
