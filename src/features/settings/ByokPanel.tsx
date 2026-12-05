import { useEffect, useRef, useState } from 'react'
import { ByokError, DEFAULT_MODELS, sendByok, validateCustomBaseUrl, type ByokProvider } from '../../core/ai/byok'
import type { MessageKey } from '../../i18n'
import { Toggle } from './controls'
import type { Ctx } from './rows'

const errors: Record<string, MessageKey> = {
  permission: 'ai.byok.permission',
  auth: 'ai.byok.auth',
  rate: 'ai.byok.rate',
  timeout: 'ai.byok.timeout',
  response: 'ai.byok.response',
  refusal: 'ai.byok.refusal',
  input: 'ai.byok.input',
  provider: 'ai.byok.providerError',
  network: 'ai.byok.network',
}

export type AiMethod = 'chat' | 'api'
export type ByokErrorState = { key: MessageKey; detail?: string }
type Saved = { method: AiMethod; provider: ByokProvider; models: Record<ByokProvider, string>; baseUrl: string }

const SAVED_KEY = 'promptab.ai.connection'
const SESSION_REMEMBER_KEY = 'promptab.ai.rememberSessionKey'
const SESSION_KEY = 'promptab.ai.sessionKey'
const PROVIDERS: ByokProvider[] = ['anthropic', 'openai', 'custom']

/** The chosen method, provider, base URL and model are remembered on this device. The API key is never written to localStorage. */
function readSaved(): Saved {
  const fallback: Saved = { method: 'chat', provider: 'anthropic', models: { ...DEFAULT_MODELS }, baseUrl: '' }
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null')
    if (!value || typeof value !== 'object') return fallback
    const { method, provider, models, baseUrl } = value as Partial<Saved>
    return {
      method: method === 'api' ? 'api' : 'chat',
      provider: PROVIDERS.includes(provider as ByokProvider) ? provider as ByokProvider : 'anthropic',
      models: Object.fromEntries(PROVIDERS.map(name => {
        const model = models && typeof models === 'object' ? (models as Record<string, unknown>)[name] : undefined
        return [name, typeof model === 'string' && model.length <= 200 ? model : DEFAULT_MODELS[name]]
      })) as Record<ByokProvider, string>,
      baseUrl: typeof baseUrl === 'string' && baseUrl.length <= 500 ? baseUrl : '',
    }
  } catch { return fallback }
}

function readSessionRemember(): boolean {
  try { return sessionStorage.getItem(SESSION_REMEMBER_KEY) === '1' } catch { return false }
}

function readSessionKey(): string {
  try { return readSessionRemember() ? sessionStorage.getItem(SESSION_KEY) ?? '' : '' } catch { return '' }
}

/**
 * How the workbench reaches an AI: by copy and paste through a chat the person already uses, or straight to a
 * provider with their own key. By default the key lives only in memory and may optionally live in sessionStorage.
 */
export function useAiConnection() {
  const [saved, setSaved] = useState(readSaved)
  const [rememberSession, setRememberSessionState] = useState(readSessionRemember)
  const [key, setKeyState] = useState(readSessionKey)
  // Each provider keeps its own key, so switching never sends one provider's key to another.
  const keys = useRef<Partial<Record<ByokProvider, string>>>({ [saved.provider]: key })
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<ByokErrorState | null>(null)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => { pending.current?.abort(); pending.current = null }, [])

  const save = (patch: Partial<Saved>) => setSaved(current => {
    const next = { ...current, ...patch }
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(next)) } catch { /* Remembering is a convenience only. */ }
    return next
  })

  const setKey = (nextKey: string) => {
    keys.current[saved.provider] = nextKey
    setKeyState(nextKey)
    if (rememberSession) {
      try { sessionStorage.setItem(SESSION_KEY, nextKey) } catch { /* Ignore session storage errors. */ }
    }
  }

  const setProvider = (provider: ByokProvider) => {
    const nextKey = keys.current[provider] ?? ''
    setError(null)
    setKeyState(nextKey)
    save({ provider })
    if (rememberSession) {
      try {
        if (nextKey) sessionStorage.setItem(SESSION_KEY, nextKey)
        else sessionStorage.removeItem(SESSION_KEY)
      } catch { /* Ignore session storage errors. */ }
    }
  }

  const setRememberSession = (enabled: boolean) => {
    setRememberSessionState(enabled)
    try {
      if (enabled) {
        sessionStorage.setItem(SESSION_REMEMBER_KEY, '1')
        sessionStorage.setItem(SESSION_KEY, key)
      } else {
        sessionStorage.removeItem(SESSION_REMEMBER_KEY)
        sessionStorage.removeItem(SESSION_KEY)
      }
    } catch { /* Ignore session storage errors. */ }
  }

  const model = saved.models[saved.provider]
  const baseCheck = saved.provider === 'custom' ? validateCustomBaseUrl(saved.baseUrl) : null
  const ready = !!model.trim() && (saved.provider === 'custom' ? (!!baseCheck?.ok && (baseCheck.isLocal || !!key.trim())) : !!key.trim())

  function send(prompt: string, onReply: (reply: string) => void) {
    if (pending.current || !ready) return
    const controller = new AbortController()
    pending.current = controller
    setSending(true)
    setError(null)
    try {
      const request = sendByok({
        provider: saved.provider,
        model: model.trim(),
        key: key.trim(),
        prompt,
        baseUrl: saved.provider === 'custom' ? saved.baseUrl.trim() : undefined,
        signal: controller.signal,
      })
      void request.then(reply => {
        if (pending.current === controller && !controller.signal.aborted) onReply(reply)
      }).catch((cause: unknown) => {
        if (pending.current === controller && !controller.signal.aborted) {
          if (cause instanceof ByokError) setError({ key: errors[cause.code] ?? 'ai.byok.error', detail: cause.detail })
          else if (cause instanceof Error) setError({ key: errors[cause.message] ?? 'ai.byok.error' })
          else setError({ key: 'ai.byok.error' })
        }
      }).finally(() => {
        if (pending.current === controller) { pending.current = null; setSending(false) }
      })
    } catch {
      pending.current = null
      setSending(false)
      setError({ key: 'ai.byok.error' })
    }
  }

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setSending(false)
  }

  return {
    method: saved.method, setMethod: (method: AiMethod) => { cancel(); setError(null); save({ method }) },
    provider: saved.provider, setProvider,
    baseUrl: saved.baseUrl, setBaseUrl: (baseUrl: string) => { setError(null); save({ baseUrl }) },
    baseCheck,
    model, setModel: (value: string) => save({ models: { ...saved.models, [saved.provider]: value } }),
    key, setKey, rememberSession, setRememberSession, ready, sending, error, send, cancel,
  }
}

export type AiConnection = ReturnType<typeof useAiConnection>

/** Provider, model and key fields, with what sending shares folded under a disclosure. */
export function ByokFields({ ctx, connection }: { ctx: Ctx; connection: AiConnection }) {
  const { t } = ctx
  const { provider, setProvider, baseUrl, setBaseUrl, baseCheck, model, setModel, key, setKey, rememberSession, setRememberSession, sending } = connection
  const baseUrlProblem = provider === 'custom' && baseUrl.trim() !== '' && baseCheck && !baseCheck.ok
    ? t(baseCheck.reason === 'insecure' ? 'ai.byok.baseUrlInsecure' : 'ai.byok.baseUrlInvalid')
    : null
  return <div className="sd-ai-byok">
    <div className="sd-ai-fields">
      <div>
        <label className="sd-label" htmlFor="byok-provider">{t('ai.byok.provider')}</label>
        <select id="byok-provider" className="sd-input" value={provider} disabled={sending} onChange={event => setProvider(event.target.value as ByokProvider)}>
          <option value="anthropic">Anthropic</option>
          <option value="openai">OpenAI</option>
          <option value="custom">{t('ai.byok.providerCustom')}</option>
        </select>
      </div>
      <div>
        <label className="sd-label" htmlFor="byok-model">{t('ai.byok.model')}</label>
        <input id="byok-model" className="sd-input" value={model} disabled={sending} autoComplete="off" spellCheck={false} placeholder={provider === 'openai' ? 'gpt-…' : provider === 'custom' ? 'deepseek-chat / llama3' : undefined} onChange={event => setModel(event.target.value)} />
      </div>
    </div>
    {provider === 'custom' && (
      <div>
        <label className="sd-label" htmlFor="byok-base-url">{t('ai.byok.baseUrl')}</label>
        <input
          id="byok-base-url"
          className="sd-input"
          type="url"
          value={baseUrl}
          disabled={sending}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('ai.byok.baseUrlPlaceholder')}
          aria-invalid={baseUrlProblem ? true : undefined}
          onChange={event => setBaseUrl(event.target.value)}
        />
        {baseUrlProblem && <p className="sd-ai-problem" role="alert">{baseUrlProblem}</p>}
      </div>
    )}
    <label className="sd-label" htmlFor="byok-key">{t('ai.byok.key')}</label>
    <input
      id="byok-key"
      className="sd-input"
      type="password"
      value={key}
      disabled={sending}
      autoComplete="off"
      spellCheck={false}
      placeholder={provider === 'custom' && baseCheck?.ok && baseCheck.isLocal ? t('ai.byok.keyOptionalLocal') : undefined}
      onChange={event => setKey(event.target.value)}
    />
    <Toggle label={t('ai.byok.rememberSession')} checked={rememberSession} disabled={sending} onChange={setRememberSession} />
    <details className="sd-ai-more">
      <summary>{t('ai.byok.privacy')}</summary>
      <p className="sd-hint">{t('ai.byok.description')}</p>
      <p className="sd-hint">{t('ai.byok.rememberSessionHint')}</p>
      <p className="sd-hint">{t('ai.byok.domains')} <code>api.anthropic.com</code> / <code>api.openai.com</code></p>
      <p className="sd-hint">{t('ai.byok.data')}</p>
    </details>
  </div>
}
