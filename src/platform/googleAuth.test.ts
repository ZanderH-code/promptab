import { describe, expect, it, vi } from 'vitest'
import { DRIVE_SCOPE, DriveAuthError } from '../core/gdrive'
import { DriveScopeError, authUrl, createGoogleAuth, createWebGoogleAuth, parseAuthRedirect, webRedirectUri } from './googleAuth'

const base64url = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const idToken = (claims: Record<string, unknown>, aud = 'client') => `${base64url({ alg: 'RS256' })}.${base64url({ iss: 'https://accounts.google.com', aud, ...claims })}.sig`
const redirect = (fields: Record<string, string>) => `https://abc.chromiumapp.org/#${new URLSearchParams(fields)}`
const flow = { state: 's', nonce: 'n' }
const grant = (extra: Record<string, string> = {}) => ({ access_token: 't', expires_in: '3599', scope: `openid ${DRIVE_SCOPE}`, state: 's', id_token: idToken({ sub: 'user-1', nonce: 'n' }), ...extra })

describe('Google sign-in redirect', () => {
  it('asks for the account ID and the Drive app folder only, silently on the known account or with a picker', () => {
    const silent = new URL(authUrl('client', 'https://abc.chromiumapp.org/', { ...flow, account: 'user-1' }, false))
    expect(Object.fromEntries(silent.searchParams)).toMatchObject({ client_id: 'client', response_type: 'token id_token', scope: `openid ${DRIVE_SCOPE}`, state: 's', nonce: 'n', prompt: 'none', login_hint: 'user-1' })
    const interactive = new URL(authUrl('client', 'r', { ...flow, account: 'user-1' }, true)).searchParams
    expect(interactive.get('prompt')).toBe('select_account')
    expect(interactive.has('login_hint')).toBe(false)
  })

  it('accepts only its own state and nonce, with a token, an account and Drive access', () => {
    expect(parseAuthRedirect(redirect(grant()), flow, 'client', 1000)).toEqual({ token: 't', expiresAt: 3_600_000, account: 'user-1' })
    expect(() => parseAuthRedirect(redirect(grant({ state: 'other' })), flow, 'client', 0)).toThrow(DriveAuthError)
    expect(() => parseAuthRedirect(redirect({ error: 'interaction_required', state: 's' }), flow, 'client', 0)).toThrow(DriveAuthError)
    expect(() => parseAuthRedirect(redirect(grant({ expires_in: '0' })), flow, 'client', 0)).toThrow(DriveAuthError)
    expect(() => parseAuthRedirect(redirect(grant({ id_token: idToken({ sub: 'user-1', nonce: 'replayed' }) })), flow, 'client', 0)).toThrow(DriveAuthError)
    expect(() => parseAuthRedirect(redirect(grant({ id_token: idToken({ sub: 'user-1', nonce: 'n', aud: 'someone-else' }) })), flow, 'client', 0)).toThrow(DriveAuthError)
    expect(() => parseAuthRedirect(redirect(grant({ scope: 'openid' })), flow, 'client', 0)).toThrow(DriveScopeError)
  })
})

describe('Google token cache', () => {
  function identity(accounts: string[] = []) {
    const launches: { url: string; interactive: boolean }[] = []
    return {
      launches,
      getRedirectURL: () => 'https://abc.chromiumapp.org/',
      launchWebAuthFlow: vi.fn(async (details: { url: string; interactive: boolean }) => {
        launches.push(details)
        const params = new URL(details.url).searchParams
        const sub = accounts[launches.length - 1] ?? 'user-1'
        return redirect({ access_token: `t${launches.length}`, expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: params.get('state')!, id_token: idToken({ sub, nonce: params.get('nonce') }) })
      }),
    }
  }
  const area = () => { const data: Record<string, unknown> = {}; return { data, get: async (key: string) => (key in data ? { [key]: data[key] } : {}), set: async (items: Record<string, unknown>) => { Object.assign(data, items) }, remove: async (key: string) => { delete data[key] } } }
  const lock = <T,>(task: () => Promise<T>) => task()

  it('reuses a session token until a minute before expiry, then renews silently on the same account', async () => {
    const id = identity(), session = area(), local = area()
    let time = 0
    const auth = createGoogleAuth(id, session, { clientId: 'client', now: () => time, lock, firefox: false, local })
    await auth.signIn()
    expect(id.launches[0].interactive).toBe(true)
    expect(local.data['mnt.gdrive.account']).toBe('user-1')
    expect(await auth.token()).toBe('t1')
    // Another tab of the same browser session reads the shared session cache instead of signing in again.
    expect(await createGoogleAuth(id, session, { clientId: 'client', now: () => time, lock }).token()).toBe('t1')
    time = 3_540_001
    expect(await auth.token()).toBe('t2')
    expect(id.launches[1]).toMatchObject({ interactive: false, abortOnLoadForNonInteractive: false })
    expect(new URL(id.launches[1].url).searchParams.get('login_hint')).toBe('user-1')
    await auth.invalidate('t2')
    expect(session.data['mnt.gdrive.token']).toBeUndefined()
  })

  it('refuses a silent renewal that lands on a different Google account', async () => {
    const local = area()
    const onAccountChange = vi.fn(async () => {})
    const auth = createGoogleAuth(identity(['user-1', 'user-2']), area(), { clientId: 'client', lock, firefox: false, local, onAccountChange })
    await auth.signIn()
    expect(onAccountChange).not.toHaveBeenCalled()
    await auth.invalidate('t1')
    // The new token belongs to user-2; returning it would let the in-flight request touch the wrong folder.
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
    // The switch is deferred to a later interactive commit, so re-picking user-1 still resumes merging.
    expect(onAccountChange).not.toHaveBeenCalled()
    expect(local.data['mnt.gdrive.account']).toBe('user-1')
  })

  it('never uses a cached token that another tab\'s account switch invalidated', async () => {
    const local = area()
    const auth = createGoogleAuth(identity(), area(), { clientId: 'client', lock, firefox: false, local })
    await auth.signIn()
    expect(await auth.token()).toBe('t1')
    // Another tab switches this browser to a different Google account; this token belongs to the old one.
    local.data['mnt.gdrive.account'] = 'user-2'
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
    // A token cached without an account (an earlier build) is not trusted either.
    local.data['mnt.gdrive.account'] = 'user-1'
    const session = area()
    session.data['mnt.gdrive.token'] = { token: 'legacy', expiresAt: 3_600_000 }
    const id = identity(['user-1'])
    const relaunched = createGoogleAuth(id, session, { clientId: 'client', now: () => 0, lock, firefox: false, local })
    // It renews instead of reusing the unbound token.
    expect(await relaunched.token()).not.toBe('legacy')
  })

  it('aborts a silent renewal when another tab switched accounts under it', async () => {
    const local = area()
    local.data['mnt.gdrive.account'] = 'user-1'
    const launches: { interactive: boolean }[] = []
    const id = {
      getRedirectURL: () => 'https://abc.chromiumapp.org/',
      launchWebAuthFlow: vi.fn(async (details: { url: string; interactive: boolean }) => {
        launches.push(details)
        const params = new URL(details.url).searchParams
        // A concurrent tab commits its own account switch while the silent page is open.
        local.data['mnt.gdrive.account'] = 'user-2'
        return redirect({ access_token: 't1', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: params.get('state')!, id_token: idToken({ sub: 'user-1', nonce: params.get('nonce') }) })
      }),
    }
    const onAccountChange = vi.fn(async () => {})
    const auth = createGoogleAuth(id, area(), { clientId: 'client', now: () => 0, lock, firefox: false, local, onAccountChange })
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
    expect(launches[0].interactive).toBe(false)
    expect(onAccountChange).not.toHaveBeenCalled()
    expect(local.data['mnt.gdrive.account']).toBe('user-2')
  })

  it('re-reads the account under the lock after a picker instead of trusting the flow', async () => {
    const local = area()
    local.data['mnt.gdrive.account'] = 'user-1'
    const onAccountChange = vi.fn(async () => {})
    const id = {
      getRedirectURL: () => 'https://abc.chromiumapp.org/',
      launchWebAuthFlow: vi.fn(async (details: { url: string }) => {
        const params = new URL(details.url).searchParams
        // Another tab resolves the same account while this picker is still open.
        local.data['mnt.gdrive.account'] = 'user-2'
        return redirect({ access_token: 't2', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: params.get('state')!, id_token: idToken({ sub: 'user-2', nonce: params.get('nonce') }) })
      }),
    }
    const auth = createGoogleAuth(id, area(), { clientId: 'client', lock, firefox: false, local, onAccountChange })
    await auth.signIn()
    // The stored account already matches what the picker returned, so nothing needs clearing.
    expect(onAccountChange).not.toHaveBeenCalled()
    expect(local.data['mnt.gdrive.account']).toBe('user-2')
  })

  it('applies an interactive account switch to the stored account and the sync base under the sync lock', async () => {
    const local = area()
    const onAccountChange = vi.fn(async () => {})
    const syncLock = vi.fn(<T,>(task: () => Promise<T>) => task())
    const auth = createGoogleAuth(identity(['user-1', 'user-2']), area(), { clientId: 'client', lock, firefox: false, local, onAccountChange, syncLock: syncLock as unknown as <T>(task: () => Promise<T>) => Promise<T> })
    await auth.signIn()
    expect(syncLock).toHaveBeenCalledTimes(1)
    await auth.signIn()
    expect(syncLock).toHaveBeenCalledTimes(2)
    expect(onAccountChange).toHaveBeenCalledTimes(1)
    expect(local.data['mnt.gdrive.account']).toBe('user-2')
    expect(await auth.account()).toBe('user-2')
    await auth.signOut()
    expect(local.data['mnt.gdrive.account']).toBeUndefined()
    expect(await auth.account()).toBeUndefined()
  })

  it('passes no Chromium-only options to Firefox and maps a failed silent renewal to sign-in required', async () => {
    const id = identity()
    const auth = createGoogleAuth(id, undefined, { clientId: 'client', lock, firefox: true })
    await auth.token()
    expect(Object.keys(id.launches[0]).sort()).toEqual(['interactive', 'url'])
    id.launchWebAuthFlow.mockRejectedValueOnce(new Error('User interaction required.'))
    await auth.invalidate('t1')
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
  })

  it('refuses to start without a client ID', async () => {
    await expect(createGoogleAuth(identity(), undefined, { clientId: '', lock }).signIn()).rejects.toThrow('not configured')
  })

  it('never renews silently without a known account, so Google cannot pick the browser default', async () => {
    const id = identity(['user-2'])
    const auth = createGoogleAuth(id, area(), { clientId: 'client', lock, firefox: false, local: area() })
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
    expect(id.launchWebAuthFlow).not.toHaveBeenCalled()
  })

  it('binds a token request and a Delete sign-in to the expected account', async () => {
    const local = area()
    const onAccountChange = vi.fn(async () => {})
    const id = identity(['user-1', 'user-2'])
    const auth = createGoogleAuth(id, area(), { clientId: 'client', lock, firefox: false, local, onAccountChange })
    await auth.signIn()
    expect(await auth.token('user-1')).toBe('t1')
    await expect(auth.token('user-2')).rejects.toBeInstanceOf(DriveAuthError)
    // The picker returns user-2 for a sign-in that may only return user-1: refuse without switching this device.
    await expect(auth.signIn('delete', 'user-1')).rejects.toBeInstanceOf(DriveAuthError)
    expect(local.data['mnt.gdrive.account']).toBe('user-1')
    expect(onAccountChange).not.toHaveBeenCalled()
  })
})

describe('web Google sign-in', () => {
  const area = () => { const data: Record<string, unknown> = {}; return { data, get: async (key: string) => (key in data ? { [key]: data[key] } : {}), set: async (items: Record<string, unknown>) => { Object.assign(data, items) }, remove: async (keys: string | string[]) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key] } } }
  const location = () => ({ origin: 'https://site.example', pathname: '/promptab/app/', search: '', hash: '', assign: vi.fn() })
  const history = () => ({ replaceState: vi.fn() })

  it('redirects the whole page to Google with the site as the return address', async () => {
    const loc = location()
    const session = area()
    const navigate = vi.fn()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local: area(), location: loc, history: history(), navigate, now: () => 0 })
    expect(auth.mode).toBe('redirect')
    await auth.signIn()
    const url = new URL(navigate.mock.calls[0][0])
    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('client_id')).toBe('web-client')
    expect(url.searchParams.get('redirect_uri')).toBe('https://site.example/promptab/app/')
    expect(url.searchParams.get('response_type')).toBe('token id_token')
    expect(url.searchParams.get('scope')).toBe(`openid ${DRIVE_SCOPE}`)
    expect(url.searchParams.get('prompt')).toBe('select_account')
    expect(webRedirectUri(loc)).toBe('https://site.example/promptab/app/')
    // No client secret or PKCE verifier is sent; the implicit flow has none.
    expect(loc.assign).not.toHaveBeenCalled()
    expect(session.data['mnt.gdrive.web.flow']).toMatchObject({ state: url.searchParams.get('state'), nonce: url.searchParams.get('nonce') })
  })

  it('refuses to start without session storage for the redirect state', async () => {
    vi.stubGlobal('sessionStorage', undefined)
    try {
      const navigate = vi.fn()
      const auth = createWebGoogleAuth({ clientId: 'web-client', local: area(), location: location(), history: history(), navigate })
      await expect(auth.signIn()).rejects.toThrow('session storage')
      expect(navigate).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('reads the returned token once, validates state and removes it from the address bar', async () => {
    const loc = location()
    const session = area()
    const local = area()
    const navigate = vi.fn()
    const record = history()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local, location: loc, history: record, navigate, now: () => 1_000 })
    await auth.signIn('enable')
    const url = new URL(navigate.mock.calls[0][0])
    loc.hash = `#${new URLSearchParams({ access_token: 'web-token', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: url.searchParams.get('state')!, id_token: idToken({ sub: 'user-9', nonce: url.searchParams.get('nonce')! }, 'web-client') })}`
    expect(await auth.token()).toBe('web-token')
    expect(record.replaceState).toHaveBeenCalledWith(null, '', '/promptab/app/')
    expect(local.data['mnt.gdrive.account']).toBe('user-9')
    // The token lives in session storage, never local storage that backups read.
    expect(local.data['mnt.gdrive.token']).toBeUndefined()
    expect(session.data['mnt.gdrive.token']).toMatchObject({ token: 'web-token', expiresAt: 3_601_000 })
    expect(session.data['mnt.gdrive.web.flow']).toBeUndefined()
  })

  it('rejects a foreign state, a cancelled flow, a scope without Drive, and an expired token', async () => {
    const flow = { state: 's', nonce: 'n', intent: 'enable' }
    const grant = (extra: Record<string, string> = {}) => `#${new URLSearchParams({ access_token: 't', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: 's', id_token: idToken({ sub: 'user-1', nonce: 'n' }, 'web-client'), ...extra })}`
    const attempt = async (hash: string, now = 0) => {
      const loc = location()
      const session = area()
      session.data['mnt.gdrive.web.flow'] = flow
      loc.hash = hash
      return createWebGoogleAuth({ clientId: 'web-client', session, local: area(), location: loc, history: history(), now: () => now }).token()
    }
    await expect(attempt(grant({ state: 'other' }))).rejects.toBeInstanceOf(DriveAuthError)
    await expect(attempt(`#${new URLSearchParams({ error: 'access_denied', state: 's' })}`)).rejects.toBeInstanceOf(DriveAuthError)
    await expect(attempt(grant({ scope: 'openid' }))).rejects.toBeInstanceOf(DriveScopeError)
    expect(await attempt(grant())).toBe('t')
    // No page can renew silently without navigating away, so an expired cached token asks the person to sign in.
    const session = area()
    session.data['mnt.gdrive.token'] = { token: 't', expiresAt: 3_600_000 }
    const expired = createWebGoogleAuth({ clientId: 'web-client', session, local: area(), location: location(), history: history(), now: () => 3_600_000 })
    await expect(expired.token()).rejects.toBeInstanceOf(DriveAuthError)
  })

  it('reports a tab\'s one-time intent only while its own redirect is waiting', async () => {
    const loc = location()
    const session = area()
    const navigate = vi.fn()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local: area(), location: loc, history: history(), navigate })
    await auth.signIn('delete')
    const url = new URL(navigate.mock.calls[0][0])
    // No redirect yet: an intent stored by an earlier flow is not reported.
    expect(await auth.intent?.()).toBeUndefined()
    loc.hash = `#${new URLSearchParams({ state: 'someone-else', error: 'access_denied' })}`
    expect(await auth.intent?.()).toBeUndefined()
    loc.hash = `#${new URLSearchParams({ state: url.searchParams.get('state')!, error: 'access_denied' })}`
    expect(await auth.intent?.()).toBe('delete')
    // A new sign-in replaces the flow, so the earlier intent cannot be replayed by an old address bar.
    await auth.signIn('enable')
    expect(await auth.intent?.()).toBeUndefined()
    await auth.signOut()
    expect(session.data['mnt.gdrive.web.flow']).toBeUndefined()
  })

  it('never uses a cached web token issued for another account', async () => {
    const session = area()
    const local = area()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local, location: location(), history: history(), now: () => 0 })
    session.data['mnt.gdrive.token'] = { token: 'a', expiresAt: 3_600_000, account: 'user-1' }
    local.data['mnt.gdrive.account'] = 'user-2'
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
    // A token cached without an account (an earlier build) is not trusted either.
    local.data['mnt.gdrive.account'] = 'user-1'
    session.data['mnt.gdrive.token'] = { token: 'a', expiresAt: 3_600_000 }
    await expect(auth.token()).rejects.toBeInstanceOf(DriveAuthError)
  })

  it('reports a different Google account and forgets everything on sign-out', async () => {
    const loc = location()
    const session = area()
    const local = area()
    local.data['mnt.gdrive.account'] = 'user-1'
    const onAccountChange = vi.fn(async () => {})
    const navigate = vi.fn()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local, location: loc, history: history(), navigate, onAccountChange, now: () => 0 })
    await auth.signIn()
    const url = new URL(navigate.mock.calls[0][0])
    loc.hash = `#${new URLSearchParams({ access_token: 't', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: url.searchParams.get('state')!, id_token: idToken({ sub: 'user-2', nonce: url.searchParams.get('nonce')! }, 'web-client') })}`
    expect(await auth.token()).toBe('t')
    expect(onAccountChange).toHaveBeenCalledTimes(1)
    expect(local.data['mnt.gdrive.account']).toBe('user-2')
    await auth.signOut()
    expect(local.data['mnt.gdrive.account']).toBeUndefined()
    expect(session.data['mnt.gdrive.token']).toBeUndefined()
  })

  it('keeps a device signed out when a re-sign-in returns after another tab signed out', async () => {
    const loc = location()
    const session = area()
    const local = area()
    local.data['mnt.gdrive.account'] = 'user-1'
    const navigate = vi.fn()
    const record = history()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local, location: loc, history: record, navigate, now: () => 0 })
    await auth.signIn()
    const url = new URL(navigate.mock.calls[0][0])
    delete local.data['mnt.gdrive.account']
    loc.hash = `#${new URLSearchParams({ access_token: 'new', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: url.searchParams.get('state')!, id_token: idToken({ sub: 'user-1', nonce: url.searchParams.get('nonce')! }, 'web-client') })}`
    expect(await auth.intent?.()).toBeUndefined()
    expect(record.replaceState).toHaveBeenCalled()
    expect(local.data['mnt.gdrive.account']).toBeUndefined()
    expect(session.data['mnt.gdrive.token']).toBeUndefined()
    expect(auth.redirectError?.()).toBeInstanceOf(DriveAuthError)
  })

  it('refuses a Delete redirect that returns a different account, without switching this device', async () => {
    const loc = location()
    const session = area()
    const local = area()
    local.data['mnt.gdrive.account'] = 'user-1'
    session.data['mnt.gdrive.token'] = { token: 'old', expiresAt: 3_600_000, account: 'user-1' }
    const onAccountChange = vi.fn(async () => {})
    const navigate = vi.fn()
    const record = history()
    const auth = createWebGoogleAuth({ clientId: 'web-client', session, local, location: loc, history: record, navigate, now: () => 0, onAccountChange })
    await auth.signIn('delete', 'user-1')
    const url = new URL(navigate.mock.calls[0][0])
    loc.hash = `#${new URLSearchParams({ access_token: 'new', expires_in: '3600', scope: `openid ${DRIVE_SCOPE}`, state: url.searchParams.get('state')!, id_token: idToken({ sub: 'user-2', nonce: url.searchParams.get('nonce')! }, 'web-client') })}`
    // Reading the intent consumes the redirect, so the token leaves the address bar at once.
    expect(await auth.intent?.()).toBe('delete')
    expect(record.replaceState).toHaveBeenCalled()
    expect(local.data['mnt.gdrive.account']).toBe('user-1')
    expect(onAccountChange).not.toHaveBeenCalled()
    // The rejection is reported to the next Drive call, which therefore never runs as either account.
    await expect(auth.token('user-1')).rejects.toBeInstanceOf(DriveAuthError)
    expect(await auth.token('user-1')).toBe('old')
    await expect(auth.token('user-2')).rejects.toBeInstanceOf(DriveAuthError)
  })
})
