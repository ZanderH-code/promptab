import { extensionApi, isExtensionEnvironment, isFirefoxExtension } from '../../platform/extension'

export type ByokProvider = 'anthropic' | 'openai' | 'custom'
export type ByokErrorCode = 'permission' | 'auth' | 'rate' | 'timeout' | 'cancelled' | 'response' | 'refusal' | 'input' | 'provider' | 'network'

export class ByokError extends Error {
  constructor(readonly code: ByokErrorCode, readonly detail?: string) {
    super(code)
    this.name = 'ByokError'
  }
}

type Input = { provider: ByokProvider; model: string; key: string; prompt: string; baseUrl?: string; signal?: AbortSignal }
const origins: Record<'anthropic' | 'openai', string> = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com' }
const MAX_RESPONSE = 512 * 1024
/** Prefilled model per provider; the person can type any other model ID. */
export const DEFAULT_MODELS: Record<ByokProvider, string> = { anthropic: 'claude-opus-5-5', openai: '', custom: '' }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export type BaseUrlCheck =
  | { ok: true; origin: string; endpoint: string; isLocal: boolean }
  | { ok: false; reason: 'empty' | 'invalid' | 'insecure' }

export function validateCustomBaseUrl(raw: string): BaseUrlCheck {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  let url: URL
  try { url = new URL(trimmed) } catch { return { ok: false, reason: 'invalid' } }
  if (url.username || url.password) return { ok: false, reason: 'invalid' }
  const isLocal = LOCAL_HOSTS.has(url.hostname.toLowerCase())
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) return { ok: false, reason: 'insecure' }
  const cleanPath = url.pathname.replace(/\/+$/, '')
  const endpoint = cleanPath.endsWith('/chat/completions')
    ? `${url.origin}${cleanPath}`
    : cleanPath.endsWith('/v1')
      ? `${url.origin}${cleanPath}/chat/completions`
      : `${url.origin}${cleanPath}/v1/chat/completions`
  return { ok: true, origin: url.origin, endpoint, isLocal }
}

function sanitizeDetail(text: string, key: string): string | undefined {
  let clean = text
  const trimmedKey = key.trim()
  if (trimmedKey) clean = clean.split(trimmedKey).join('[redacted]')
  clean = clean.replace(/\s+/g, ' ').trim()
  if (!clean) return undefined
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean
}

async function extractOpenAiErrorDetail(response: Response, key: string): Promise<string | undefined> {
  try {
    const raw = (await response.text()).slice(0, 8192)
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: unknown }; message?: unknown }
      if (typeof parsed.error?.message === 'string') return sanitizeDetail(parsed.error.message, key)
      if (typeof parsed.message === 'string') return sanitizeDetail(parsed.message, key)
    } catch { /* Non-JSON error body falls back to status text. */ }
    return sanitizeDetail(raw || `HTTP ${response.status}`, key)
  } catch {
    return `HTTP ${response.status}`
  }
}

async function boundedFetch(url: RequestInfo | URL, options?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...options, redirect: 'error', credentials: 'omit' })
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE || !response.body) throw new ByokError('response')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_RESPONSE) { await reader.cancel(); throw new ByokError('response') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers })
}

export async function sendByok(input: Input): Promise<string> {
  let origin: string
  let endpoint: string
  let isLocal = false
  if (input.provider === 'custom') {
    const check = validateCustomBaseUrl(input.baseUrl ?? '')
    if (!check.ok) throw new ByokError('input')
    origin = check.origin
    endpoint = check.endpoint
    isLocal = check.isLocal
  } else {
    origin = origins[input.provider]
    endpoint = `${origin}/v1/chat/completions`
  }

  const trimmedKey = input.key.trim()
  if (!origin || (!trimmedKey && !isLocal) || !input.model.trim() || !input.prompt.trim() || input.prompt.length > 100000 || (trimmedKey && input.prompt.includes(trimmedKey))) {
    throw new ByokError('input')
  }
  const extension = isExtensionEnvironment()
  const permissions = extensionApi()?.permissions
  if (extension && !permissions) throw new ByokError('permission')
  if (permissions && extension) {
    // Keep every browser permission request in the click handler before the first await.
    const permissionRequest = { origins: [`${origin}/*`] as string[] }
    if (isFirefoxExtension()) Object.assign(permissionRequest, { data_collection: ['authenticationInfo', 'personalCommunications'] })
    let granted: boolean
    try { granted = await permissions.request(permissionRequest) }
    catch { throw new ByokError('permission') }
    if (!granted) throw new ByokError('permission')
  }
  if (input.signal?.aborted) throw new ByokError('cancelled')
  const controller = new AbortController()
  const cancel = () => controller.abort()
  input.signal?.addEventListener('abort', cancel, { once: true })
  if (input.signal?.aborted) controller.abort()
  let timedOut = false
  let sdkErrors: typeof import('@anthropic-ai/sdk').default | undefined
  const timeout = setTimeout(() => { timedOut = true; cancel() }, 90000)
  try {
    let result: string
    if (input.provider === 'anthropic') {
      // The SDK is large and only this branch needs it, so it loads on the first Anthropic request.
      const { default: Anthropic } = await import('@anthropic-ai/sdk')
      sdkErrors = Anthropic
      const client = new Anthropic({ apiKey: input.key, baseURL: origin, dangerouslyAllowBrowser: true, maxRetries: 0, fetch: boundedFetch })
      // Server-side fallback: if the model declines for policy reasons, the API retries on its default fallback
      // model in the same call; on models without fallbacks the request simply runs alone.
      const response = await client.beta.messages.create({
        model: input.model, max_tokens: 16000, messages: [{ role: 'user', content: input.prompt }],
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      }, { signal: controller.signal })
      if (response.stop_reason === 'refusal') throw new ByokError('refusal')
      if (response.stop_reason !== 'end_turn') throw new ByokError('response')
      result = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    } else {
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      if (trimmedKey) headers.authorization = `Bearer ${trimmedKey}`
      const response = await boundedFetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ model: input.model, messages: [{ role: 'user', content: input.prompt }] }), signal: controller.signal })
      if (response.status === 401 || response.status === 403) throw new ByokError('auth', await extractOpenAiErrorDetail(response, input.key))
      if (response.status === 429) throw new ByokError('rate', await extractOpenAiErrorDetail(response, input.key))
      if (!response.ok) throw new ByokError('provider', await extractOpenAiErrorDetail(response, input.key))
      const data: unknown = await response.json()
      const message = (data as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] }).choices?.[0]
      if (message?.finish_reason !== 'stop' && message?.finish_reason !== undefined) throw new ByokError('response')
      result = typeof message?.message?.content === 'string' ? message.message.content : ''
    }
    if (!result.trim() || (trimmedKey && result.includes(trimmedKey))) throw new ByokError('response')
    return result
  } catch (error) {
    if (controller.signal.aborted) throw new ByokError(timedOut ? 'timeout' : 'cancelled')
    if (error instanceof ByokError) throw error
    if (sdkErrors && (error instanceof sdkErrors.AuthenticationError || error instanceof sdkErrors.PermissionDeniedError)) throw new ByokError('auth', sanitizeDetail(error.message, input.key))
    if (sdkErrors && error instanceof sdkErrors.RateLimitError) throw new ByokError('rate', sanitizeDetail(error.message, input.key))
    if (sdkErrors && error instanceof sdkErrors.APIError) throw new ByokError('provider', sanitizeDetail(error.message, input.key))
    if (error instanceof TypeError) throw new ByokError('network', sanitizeDetail(error.message, input.key))
    if (error instanceof Error && ['response', 'auth', 'rate', 'refusal'].includes(error.message)) throw new ByokError(error.message as ByokErrorCode)
    throw new ByokError('provider', error instanceof Error ? sanitizeDetail(error.message, input.key) : undefined)
  } finally {
    clearTimeout(timeout)
    input.signal?.removeEventListener('abort', cancel)
  }
}
