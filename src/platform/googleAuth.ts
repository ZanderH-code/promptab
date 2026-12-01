import { DRIVE_ORIGIN, DRIVE_SCOPE, DriveAuthError, type DriveAuth } from '../core/gdrive'
import { extensionApi, isFirefoxExtension } from './extension'
import { appLocalArea, appSessionArea } from './appStorage'
import { WEB_FLOW_KEY, pendingWebIntent, type SignInIntent, type WebFlow } from './webFlow'

type FlowDetails = { url: string; interactive: boolean; abortOnLoadForNonInteractive?: boolean; timeoutMsForNonInteractive?: number }
type Identity = { launchWebAuthFlow(details: FlowDetails): Promise<string | undefined>; getRedirectURL(path?: string): string }
type SessionArea = { get(keys: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove(keys: string): Promise<void> }
declare const browser: { identity?: Identity; storage?: { session?: SessionArea } } | undefined
declare const chrome: { identity?: Identity; storage?: { session?: SessionArea } } | undefined

/** Public OAuth client ID for the implicit grant (there is no secret). Empty in builds made without one. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID ?? ''

/**
 * The identity API, spelled out as `browser.identity` / `chrome.identity` so store review sees the API behind the
 * `identity` permission. launchWebAuthFlow is the one sign-in flow Chrome, Edge and Firefox all implement.
 */
export function extensionIdentity(): Identity | undefined {
  if (typeof browser !== 'undefined' && browser?.identity) return browser.identity
  if (typeof chrome !== 'undefined' && chrome?.identity) return { launchWebAuthFlow: details => chrome!.identity!.launchWebAuthFlow(details), getRedirectURL: path => chrome!.identity!.getRedirectURL(path) }
  return undefined
}

/** Memory-only extension storage: the token is gone when the browser closes and never reaches backups or sync. */
export function extensionSession(): SessionArea | undefined {
  if (typeof browser !== 'undefined' && browser?.storage?.session) return browser.storage.session
  if (typeof chrome !== 'undefined' && chrome?.storage?.session) return chrome.storage.session
  return undefined
}

/** Google signed in but the person unticked Drive access on the consent screen. */
export class DriveScopeError extends Error { constructor() { super('Google Drive access was not granted'); this.name = 'DriveScopeError' } }

const TOKEN_KEY = 'mnt.gdrive.token'
const ACCOUNT_KEY = 'mnt.gdrive.account'
/** Every cached token names the account it was issued for; a token is never used under another account. */
type Cached = { token: string; expiresAt: number; account: string }
type Grant = Cached
type Flow = WebFlow & { account?: string }

/** `openid` adds an ID token naming the Google account, so renewal can stay on that account when several are signed in. */
export function authUrl(clientId: string, redirectUri: string, flow: Flow, interactive: boolean): string {
  const params = new URLSearchParams({ client_id: clientId, response_type: 'token id_token', redirect_uri: redirectUri, scope: `openid ${DRIVE_SCOPE}`, state: flow.state, nonce: flow.nonce })
  params.set('prompt', interactive ? 'select_account' : 'none')
  if (!interactive && flow.account) params.set('login_hint', flow.account)
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

/** The `sub` (stable account ID) of an ID token that this sign-in asked for. The token arrived from Google over TLS on the redirect, so its claims are only checked, not its signature. */
function accountOf(idToken: string | null, clientId: string, nonce: string): string {
  let claims: { sub?: unknown; aud?: unknown; iss?: unknown; nonce?: unknown }
  try { claims = JSON.parse(atob(idToken!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) } catch { throw new DriveAuthError() }
  const issuer = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com'
  if (!issuer || claims.aud !== clientId || claims.nonce !== nonce || typeof claims.sub !== 'string' || !claims.sub) throw new DriveAuthError()
  return claims.sub
}

/** Read the implicit-grant redirect fragment. Rejects a foreign state, an error, or a grant without Drive app-folder access. */
export function parseAuthRedirect(redirect: string, flow: Flow, clientId: string, now: number): Grant {
  let hash: string
  try { hash = new URL(redirect).hash.slice(1) } catch { throw new DriveAuthError() }
  const fragment = new URLSearchParams(hash)
  if (fragment.get('state') !== flow.state || fragment.get('error')) throw new DriveAuthError()
  const token = fragment.get('access_token')
  const expiresIn = Number(fragment.get('expires_in'))
  if (!token || !Number.isFinite(expiresIn) || expiresIn <= 0) throw new DriveAuthError()
  if (!(fragment.get('scope') ?? '').split(' ').includes(DRIVE_SCOPE)) throw new DriveScopeError()
  return { token, expiresAt: now + expiresIn * 1000, account: accountOf(fragment.get('id_token'), clientId, flow.nonce) }
}

type Lock = <T>(task: () => Promise<T>) => Promise<T>
// Several new tabs can find the token expired at once; one renews it and the rest reuse the result.
const tokenLock: Lock = task => typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('mnt.gdrive.token', task) as ReturnType<typeof task> : task()

export type GoogleAuth = DriveAuth & {
  /**
   * A web flow stores its one-time intent inside the OAuth flow, so it survives the page load. `account`, when
   * given, is the only Google account this sign-in may return; picking another one fails without switching.
   */
  signIn(intent?: SignInIntent, account?: string): Promise<string | void>
  signOut(): Promise<void>
  /** The Google account ID this device currently uses, if known. */
  account(): Promise<string | undefined>
  /** The intent of the redirect this tab just returned from, only while it matches the stored flow. */
  intent?(): Promise<SignInIntent | undefined>
  /** Why the redirect this tab returned from was rejected, reported once; undefined when it was accepted. */
  redirectError?(): unknown
  /** `redirect` means signing in leaves the page; the reload finishes the job. */
  mode: 'popup' | 'redirect'
}

type AuthOptions = {
  clientId?: string; now?: () => number; lock?: Lock; firefox?: boolean
  /** Device-local storage for the signed-in account ID; it survives restarts so renewal keeps using that account. */
  local?: SessionArea
  /** Google returned a different account than the one this device synced with. */
  onAccountChange?: () => Promise<void>
  /** Guards the account switch and its stored keys against an in-flight sync. */
  syncLock?: Lock
}

// The same named lock the sync controller uses, so an interactive sign-in cannot swap accounts mid-sync.
const defaultSyncLock: Lock = task => typeof navigator !== 'undefined' && navigator.locks
  ? navigator.locks.request('mnt.sync', task) as ReturnType<typeof task>
  : task()

export function createGoogleAuth(identity: Identity, session: SessionArea | undefined, { clientId = GOOGLE_CLIENT_ID, now = () => Date.now(), lock = tokenLock, firefox = isFirefoxExtension(), local, onAccountChange, syncLock = defaultSyncLock }: AuthOptions = {}): GoogleAuth {
  let memory: Cached | null = null
  const save = async (value: Cached | null) => {
    memory = value
    if (!session) return
    if (value) await session.set({ [TOKEN_KEY]: value })
    else await session.remove(TOKEN_KEY)
  }
  const cached = async (): Promise<Cached | null> => {
    const raw = session ? (await session.get(TOKEN_KEY))[TOKEN_KEY] as Partial<Cached> | undefined : memory
    return raw && typeof raw.token === 'string' && typeof raw.expiresAt === 'number' && typeof raw.account === 'string' && raw.account
      ? { token: raw.token, expiresAt: raw.expiresAt, account: raw.account }
      : null
  }
  // Renew a minute early so a request never starts with a token about to lapse.
  const fresh = (value: Cached | null) => value && value.expiresAt - 60_000 > now() ? value.token : null
  /** A token only counts while the account it was issued for is still the account this device syncs with. */
  const usable = async (value: Cached | null, expect?: string) => {
    if (!value) return null
    if (local) {
      const stored = (await local.get(ACCOUNT_KEY))[ACCOUNT_KEY]
      if (typeof stored !== 'string' || stored !== value.account) throw new DriveAuthError()
    }
    if (expect && value.account !== expect) throw new DriveAuthError()
    return fresh(value)
  }
  const launch = async (interactive: boolean, expect?: string) => {
    if (!clientId) throw new Error('Google Drive sync is not configured in this build')
    const known = local ? (await local.get(ACCOUNT_KEY))[ACCOUNT_KEY] : undefined
    // Silent renewal only renews a named account: without one Google would pick the browser's default account.
    if (!interactive && local && typeof known !== 'string') throw new DriveAuthError()
    if (!interactive && expect && known !== expect) throw new DriveAuthError()
    const flow: Flow = { state: crypto.randomUUID(), nonce: crypto.randomUUID(), account: typeof known === 'string' ? known : undefined }
    const details: FlowDetails = { url: authUrl(clientId, identity.getRedirectURL(), flow, interactive), interactive }
    // Google's silent page may redirect from script; Chromium would otherwise abort it on load. Firefox rejects these keys.
    if (!interactive && !firefox) Object.assign(details, { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 10_000 })
    let redirect: string | undefined
    try { redirect = await identity.launchWebAuthFlow(details) } catch { throw new DriveAuthError() }
    if (!redirect) throw new DriveAuthError()
    const { account, ...value } = parseAuthRedirect(redirect, flow, clientId, now())
    // A silent renewal that lands on another account must not hand its token to the in-flight request:
    // that request would read and write the wrong Drive folder. The account switch is deferred to the
    // next interactive commit, so re-picking the known account resumes merging instead of starting over.
    if (!interactive && flow.account && flow.account !== account) throw new DriveAuthError()
    // A sign-in made for one account (deleting its cloud copy) must not switch this device to another one.
    if (expect && account !== expect) throw new DriveAuthError()
    const commit = async () => {
      // Re-read under the lock: another tab may have switched accounts since this flow started.
      const stored = local ? (await local.get(ACCOUNT_KEY))[ACCOUNT_KEY] as string | undefined : undefined
      // A silent renewal is only for the account it started with; if that changed or was signed out, abort.
      if (local && !interactive && stored !== account) throw new DriveAuthError()
      // A different account has a different Drive folder: what this device last agreed with no longer applies.
      if (local && typeof stored === 'string' && stored !== account) await onAccountChange?.()
      if (local && stored !== account) await local.set({ [ACCOUNT_KEY]: account })
      await save({ ...value, account })
    }
    // An interactive picker may legitimately switch accounts; make that switch atomic with any running sync.
    if (interactive) await syncLock(commit)
    else await commit()
    return { token: value.token, account }
  }
  return {
    async token(account) {
      const current = await usable(await cached(), account)
      if (current) return current
      return lock(async () => await usable(await cached(), account) ?? (await launch(false, account)).token)
    },
    async invalidate(token) { if ((await cached())?.token === token) await save(null) },
    async signIn(_intent, account) { return (await launch(true, account)).account },
    // Turning Drive sync off forgets the account too; turning it on again always shows Google's account picker.
    async signOut() { await save(null); await local?.remove(ACCOUNT_KEY) },
    async account() { return local ? (await local.get(ACCOUNT_KEY))[ACCOUNT_KEY] as string | undefined : undefined },
    mode: 'popup' as const,
  }
}

/**
 * Ask for Drive network access, then sign in. The permission request is the first thing this does because browsers
 * only show it during the click; Firefox also asks for the matching data-collection consent.
 */
export function connectGoogleDrive(auth: Pick<GoogleAuth, 'signIn'>, account?: string): Promise<boolean | string> {
  const permissions = extensionApi()?.permissions
  if (!permissions) return Promise.resolve(false)
  const request: Parameters<typeof permissions.request>[0] = { origins: [`${DRIVE_ORIGIN}/*`] }
  if (isFirefoxExtension()) request.data_collection = ['bookmarksInfo', 'authenticationInfo']
  return permissions.request(request).then(async granted => {
    if (!granted) return false
    try { return await auth.signIn(undefined, account) ?? true } catch (error) { if (error instanceof DriveAuthError) return false; throw error }
  })
}

const WEB_TOKEN_KEY = TOKEN_KEY

type WebLocation = {
  origin: string
  pathname: string
  search: string
  hash: string
  assign(url: string): void
}
type WebHistory = { replaceState(data: unknown, title: string, url: string): void }
export type WebAuthOptions = {
  clientId?: string
  now?: () => number
  local?: SessionArea
  session?: SessionArea
  location?: WebLocation
  history?: WebHistory
  /** Defaults to a full-page redirect; injectable for tests. */
  navigate?: (url: string) => void
  onAccountChange?: () => Promise<void>
}

/**
 * Where Google sends the web app back. Register exactly this value as an Authorized redirect URI for the
 * OAuth client (no query string): `https://zanderh-code.github.io/promptab/app/` in production.
 */
export function webRedirectUri(location: Pick<WebLocation, 'origin' | 'pathname'>): string {
  return `${location.origin}${location.pathname}`
}

/**
 * Web sign-in with the OAuth 2.0 implicit grant: a full-page redirect to Google (which works on mobile Safari
 * and Chrome) and a one-time read of the token from the returned fragment. There is no client secret. A page
 * cannot renew the token silently without leaving the page, so an expired token asks the person to sign in again.
 */
export function createWebGoogleAuth({ clientId = GOOGLE_CLIENT_ID, now = () => Date.now(), local, session, location: injectedLocation, history: injectedHistory, navigate, onAccountChange }: WebAuthOptions = {}): GoogleAuth {
  const localArea = local ?? appLocalArea() as SessionArea | undefined
  const sessionArea = session ?? appSessionArea() as SessionArea | undefined
  const location = injectedLocation ?? (typeof window === 'undefined' ? undefined : window.location as WebLocation)
  const history = injectedHistory ?? (typeof window === 'undefined' ? undefined : window.history)
  let memory: Cached | null = null
  let consumed = false
  /** Why the returned sign-in was rejected; the next Drive call reports it once. */
  let consumeError: unknown
  const takeError = () => { const error = consumeError; consumeError = undefined; return error }
  const readCached = async (): Promise<Cached | null> => {
    const raw = sessionArea ? (await sessionArea.get(WEB_TOKEN_KEY))[WEB_TOKEN_KEY] as Partial<Cached> | undefined : memory
    return raw && typeof raw.token === 'string' && typeof raw.expiresAt === 'number' && typeof raw.account === 'string' && raw.account
      ? { token: raw.token, expiresAt: raw.expiresAt, account: raw.account }
      : null
  }
  const save = async (value: Cached | null) => {
    memory = value
    if (!sessionArea) return
    if (value) await sessionArea.set({ [WEB_TOKEN_KEY]: value })
    else await sessionArea.remove(WEB_TOKEN_KEY)
  }
  const fresh = (value: Cached | null) => value && value.expiresAt - 60_000 > now() ? value.token : null
  const cleanUrl = () => {
    if (!location) return
    if (history) history.replaceState(null, '', location.pathname)
    else location.hash = ''
  }
  /** Read the token Google put in the fragment once, validate it, and remove it from the address bar. */
  const consumeRedirect = async () => {
    if (consumed || !location) return
    const fragment = location.hash.startsWith('#') ? location.hash.slice(1) : ''
    if (!fragment) return
    const params = new URLSearchParams(fragment)
    if (!params.has('access_token') && !params.has('error')) return
    consumed = true
    const stored = sessionArea ? (await sessionArea.get(WEB_FLOW_KEY))[WEB_FLOW_KEY] as Flow | undefined : undefined
    cleanUrl()
    if (!stored || typeof stored.state !== 'string' || typeof stored.nonce !== 'string' || params.get('state') !== stored.state) throw new DriveAuthError()
    if (sessionArea) await sessionArea.remove(WEB_FLOW_KEY)
    if (params.get('error')) throw new DriveAuthError()
    const token = params.get('access_token')
    const expiresIn = Number(params.get('expires_in'))
    if (!clientId || !token || !Number.isFinite(expiresIn) || expiresIn <= 0) throw new DriveAuthError()
    if (!(params.get('scope') ?? '').split(' ').includes(DRIVE_SCOPE)) throw new DriveScopeError()
    const account = accountOf(params.get('id_token'), clientId, stored.nonce)
    // A sign-in made for one account (deleting its cloud copy) never switches this device to another one.
    if (stored.account && account !== stored.account) throw new DriveAuthError()
    const previous = localArea ? (await localArea.get(ACCOUNT_KEY))[ACCOUNT_KEY] : undefined
    // A re-sign-in (no intent) only renews a signed-in device; if another tab signed out meanwhile, keep it signed out.
    if (localArea && !stored.intent && typeof previous !== 'string') throw new DriveAuthError()
    // A different account has a different Drive folder: the last agreed state no longer applies.
    if (typeof previous === 'string' && previous !== account) await onAccountChange?.()
    if (localArea) await localArea.set({ [ACCOUNT_KEY]: account })
    await save({ token, expiresAt: now() + expiresIn * 1000, account })
  }
  return {
    mode: 'redirect' as const,
    async token(account) {
      const rejected = takeError()
      if (rejected) throw rejected
      await consumeRedirect()
      const value = await readCached()
      if (value) {
        // The token is only valid under the account this page's shared storage now names.
        const stored = localArea ? (await localArea.get(ACCOUNT_KEY))[ACCOUNT_KEY] : undefined
        if (localArea && (typeof stored !== 'string' || stored !== value.account)) throw new DriveAuthError()
        if (account && value.account !== account) throw new DriveAuthError()
        const current = fresh(value)
        if (current) return current
      }
      throw new DriveAuthError()
    },
    async invalidate(token) { await consumeRedirect().catch(() => undefined); if ((await readCached())?.token === token) await save(null) },
    async signIn(intent?: SignInIntent, account?: string) {
      if (!clientId) throw new Error('Google Drive sync is not configured in this build')
      if (!location) throw new Error('Google sign-in needs a browser page')
      // The CSRF state and nonce must survive the redirect; without session storage the callback cannot be verified.
      if (!sessionArea) throw new Error('Google sign-in needs browser session storage')
      // Writing a fresh flow replaces (and therefore clears) any earlier pending intent.
      const flow: Flow = { state: crypto.randomUUID(), nonce: crypto.randomUUID(), intent, ...(account ? { account } : {}) }
      await sessionArea.set({ [WEB_FLOW_KEY]: flow })
      const url = authUrl(clientId, webRedirectUri(location), flow, true)
      if (navigate) navigate(url)
      else location.assign(url)
    },
    /** The returned flow's intent; reading it also consumes the redirect, so the token never lingers in the address bar. */
    redirectError: takeError,
    async intent() {
      const intent = await pendingWebIntent(sessionArea, location)
      try { await consumeRedirect() } catch (error) { consumeError = error }
      return intent
    },
    async signOut() {
      await save(null)
      await localArea?.remove(ACCOUNT_KEY)
      await sessionArea?.remove(WEB_FLOW_KEY)
    },
    async account() { return localArea ? (await localArea.get(ACCOUNT_KEY))[ACCOUNT_KEY] as string | undefined : undefined },
  }
}
