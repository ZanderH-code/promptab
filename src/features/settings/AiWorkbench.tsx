import { useMessagesVersion } from '../../i18n/useMessages'
import '../../i18n/ai'
import '../../i18n/lazy'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
const Gallery = lazy(() => import('./Gallery').then(m => ({ default: m.Gallery })))
import { analyzeCandidate } from '../../core/ai/analyze'
import { applyPack, exportThemePack } from '../../core/ai/apply'
import { PACK_PARTS, type AiPack, type PackPart } from '../../core/ai/pack'
import { extractCandidates } from '../../core/ai/parse'
import { buildPromptPack, buildRefinePrompt } from '../../core/ai/prompt'
import { portableCss } from '../../core/css/sanitize'
import { buildErrorFeedback, fixText, isAdvice, problemText, warningText } from '../../core/ai/report'
import type { MessageKey } from '../../i18n'
import { Dropdown } from '../../ui/Dropdown'
import { transitionPage } from '../../ui/motion'
import { useAiState } from './aiState'
import { ByokFields, useAiConnection } from './ByokPanel'
import { Segmented, Toggle } from './controls'
import type { Ctx } from './rows'
import { downloadJson } from '../../ui/download'

const MAX_REPLY_BYTES = 512 * 1024
const PART_LABELS: Record<PackPart, MessageKey> = { theme: 'ai.part.theme', background: 'ai.part.background', css: 'ai.part.css', layout: 'ai.part.layout', widgets: 'ai.part.widgets' }
/** Starting points for people who do not know what to ask for; each adds a phrase to the request. */
const IDEAS: MessageKey[] = ['ai.idea.paper', 'ai.idea.minimal', 'ai.idea.glass', 'ai.idea.contrast', 'ai.idea.terminal', 'ai.idea.gradient']

function markDynamicText(text: string, values: string[]): ReactNode {
  const dynamic = [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!dynamic.length) return text
  const pattern = new RegExp(`(${dynamic.map(value => value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&')).join('|')})`, 'g')
  return text.split(pattern).map((part, index) => dynamic.includes(part) ? <span key={index} data-user-content>{part}</span> : part)
}

function problemContent(t: Ctx['t'], problem: Parameters<typeof problemText>[1], language: Ctx['s']['language']): ReactNode {
  const text = problemText(t, problem, language)
  const values = problem.kind === 'field' ? [problem.path, problem.value] : problem.kind === 'syntax' ? [problem.message] : problem.kind === 'css' ? [problem.issue.detail ?? ''] : []
  return markDynamicText(text, values)
}

function warningContent(t: Ctx['t'], warning: Parameters<typeof warningText>[1]): ReactNode {
  const text = warningText(t, warning)
  const values = warning.kind === 'unknown-key' ? [warning.path] : warning.kind === 'font' ? [warning.path, warning.value] : warning.kind === 'css-foreign' ? [warning.name] : warning.kind === 'css-pitfall' ? [warning.pitfall.selector] : []
  return markDynamicText(text, values)
}

function themeFilename(name: string) {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${slug || 'theme'}.theme-pack.json`
}

function gallerySubmissionUrl(name: string) {
  const params = new URLSearchParams({ template: 'theme_submission.yml', title: `[Theme]: ${name}` })
  return `https://github.com/zanderh-code/promptab/issues/new?${params}`
}

export function AiWorkbench({ ctx }: { ctx: Ctx }) {
  useMessagesVersion()
  const { t, store, onError } = ctx
  const [state, set] = useAiState()
  const connection = useAiConnection()
  const api = connection.method === 'api'
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportComplete, setExportComplete] = useState(false)
  const [exportedName, setExportedName] = useState('')
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [excludeCss, setExcludeCss] = useState(false)
  const hasReply = state.reply.trim() !== ''
  const exportButton = useRef<HTMLButtonElement>(null)
  const cancelExport = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (exportOpen) cancelExport.current?.focus() }, [exportOpen])
  const closeExport = () => { setExportOpen(false); exportButton.current?.focus() }

  // Analysis always runs against the saved profile, never against the preview it may itself have produced.
  const storeState = store.getState()
  const active = storeState.profiles?.[storeState.activeProfileId] ?? ctx.profile
  const removedCssDeclarations = useMemo(() => exportOpen && !excludeCss ? portableCss(active.custom.css).removed : 0, [exportOpen, excludeCss, active.custom.css])
  const preview = storeState.preview
  const previewing = !!preview?.label && preview.profileId === active.meta.id && !preview.showingOriginal

  function createExportPack() {
    const pack = exportThemePack(active)
    if (excludeCss) delete pack.css
    return pack
  }

  function markExported(name: string) {
    setExportedName(name)
    setExportComplete(true)
  }

  function downloadTheme() {
    const pack = createExportPack()
    downloadJson(pack, themeFilename(pack.meta?.name ?? ''))
    markExported(pack.meta?.name ?? t('ai.defaultName'))
  }

  async function copyThemeReply() {
    const pack = createExportPack()
    const reply = ['```json', JSON.stringify(pack, null, 2), '```'].join('\n')
    try {
      await navigator.clipboard.writeText(reply)
      flash('ai.copied')
      markExported(pack.meta?.name ?? t('ai.defaultName'))
    } catch { onError({ key: 'ai.copyFailed' }) }
  }

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const file = useRef<HTMLInputElement>(null)
  const result = useRef<HTMLElement>(null)
  const lastAutoPreview = useRef('')
  useEffect(() => () => clearTimeout(timer.current), [])

  const candidates = useMemo(() => extractCandidates(state.reply), [state.reply])
  const pick = Math.min(state.pick, Math.max(0, candidates.length - 1))
  const candidate = candidates[pick]
  const analysis = useMemo(() => (candidate ? analyzeCandidate(candidate, active, ctx.s.language) : null), [candidate, active, ctx.s.language])
  const chosen = analysis?.pack ? PACK_PARTS.filter(part => analysis.parts[part] && !state.skip[part]) : []
  const canApply = !!analysis?.pack && chosen.length > 0
  const needsFix = !!analysis && (analysis.problems.length > 0 || analysis.warnings.some(isAdvice))
  const candidateKey = candidate ? `${state.reply}\0${pick}` : ''

  const fullPrompt = useMemo(
    () => buildPromptPack({ language: ctx.s.language, request: state.request, current: state.includeCurrent ? active : null, page: active, scheme: ctx.mode }),
    [ctx.s.language, state.request, state.includeCurrent, active, ctx.mode],
  )
  const promptOptions = { language: ctx.s.language, request: state.request, current: state.includeCurrent ? active : null, page: active, scheme: ctx.mode }

  const stopPreview = () => { if (store.getState().preview?.label) store.getState().clearPreview() }
  const fadeOutPreview = () => { if (store.getState().preview?.label) transitionPage(() => store.getState().clearPreview()) }

  function showPack(pack: AiPack, parts: PackPart[], failure: MessageKey, then?: () => void) {
    let next: ReturnType<typeof applyPack>
    try { next = applyPack(active, pack, parts) } catch { onError({ key: failure }); return }
    transitionPage(() => {
      try { store.getState().setPreview(active.meta.id, next, pack.meta?.name || t('ai.defaultName')) } catch { onError({ key: failure }); return }
      then?.()
    })
  }

  useEffect(() => {
    if (!hasReply) {
      lastAutoPreview.current = ''
      return
    }
    if (!analysis?.pack || analysis.problems.length > 0 || !canApply) return
    if (lastAutoPreview.current === candidateKey) return
    lastAutoPreview.current = candidateKey
    if (typeof store.getState().setPreview !== 'function') return
    showPack(analysis.pack, chosen, 'ai.fileFailed')
  })

  const edit = (patch: Parameters<typeof set>[0]) => { stopPreview(); set(patch) }
  const flash = (key: MessageKey) => { setNotice(key); clearTimeout(timer.current); timer.current = setTimeout(() => setNotice(null), 2500) }

  async function copy(text: string, done: MessageKey) {
    try { await navigator.clipboard.writeText(text); flash(done) } catch { onError({ key: 'ai.copyFailed' }) }
  }

  async function readFile(source?: File) {
    if (!source) return
    if (source.size > MAX_REPLY_BYTES) { onError({ key: 'ai.fileFailed' }); return }
    try { edit({ reply: await source.text(), pick: 0 }) } catch { onError({ key: 'ai.fileFailed' }) }
  }

  function receive(reply: string) {
    edit({ reply, pick: 0, change: '', skip: { theme: false, background: false, css: false, layout: false, widgets: false } })
    requestAnimationFrame(() => result.current?.scrollIntoView({ block: 'nearest' }))
  }

  function generate() {
    connection.send(fullPrompt, receive)
  }

  function followUp(fix: boolean) {
    if (!analysis || !candidate) return ''
    const change = fix ? buildErrorFeedback(t, analysis.problems, ctx.s.language, analysis.warnings) : state.change
    return buildRefinePrompt({ ...promptOptions, pack: analysis.pack ?? candidate.code, change, full: api })
  }

  function askForChange(fix: boolean) {
    const prompt = followUp(fix)
    if (!prompt) return
    if (api) connection.send(prompt, receive)
    else void copy(prompt, 'ai.copiedFollowUp')
  }

  function addIdea(key: MessageKey) {
    const idea = t(key)
    const current = state.request.trim()
    if (current.includes(idea)) return
    set({ request: current ? `${current}${t('ai.ideaJoin')}${idea}` : idea })
  }

  function showPreview() {
    if (!analysis?.pack || !canApply) return
    showPack(analysis.pack, chosen, 'ai.fileFailed')
  }

  function apply() {
    if (!analysis?.pack || !canApply) return
    showPack(analysis.pack, chosen, 'ai.fileFailed', ctx.onApplyPreview)
  }

  const candidateLabel = (index: number) => {
    const item = candidates[index]
    const n = candidates.slice(0, index + 1).filter(other => other.lang === item.lang).length
    return t(item.lang === 'json' ? 'ai.candidate.json' : 'ai.candidate.css', { n })
  }

  const replyBox = <textarea
    className="sd-code" data-user-content aria-label={t('ai.reply')} value={state.reply} rows={api ? 5 : 6} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off"
    placeholder={t('ai.replyPlaceholder')} onChange={event => edit({ reply: event.target.value, pick: 0 })}
  />

  const requestStatus = api && <>
    {connection.sending && <p className="sd-ai-progress" role="status">{t('ai.byok.sending')}</p>}
    {connection.error && <p className="sd-ai-problem" role="alert">{t(connection.error.key)}{connection.error.detail ?? ''}</p>}
  </>

  const recentSnapshots = (storeState.history?.profiles?.[active.meta.id]?.snapshots ?? []).slice(0, 4)
  const canRestoreSnapshot = recentSnapshots.length > 0 && typeof storeState.restoreSnapshot === 'function'

  const packName = analysis?.pack?.meta?.name
  const packDescription = analysis?.pack?.meta?.description
  const diagState: 'idle' | 'valid' | 'warning' | 'error' = !hasReply
    ? 'idle'
    : !analysis || analysis.problems.length > 0
      ? 'error'
      : analysis.warnings.length > 0 || analysis.fixes.length > 0
        ? 'warning'
        : 'valid'

  return (
    <div className="sd-ai">
      <section className="wb-card" aria-labelledby="ai-step1">
        <h3 id="ai-step1" className="wb-step-label">{t('ai.step1Label')}</h3>

        <label className="sd-label" htmlFor="ai-request">{t('ai.request')}</label>
        <textarea id="ai-request" className="sd-code sd-ai-request" rows={2} value={state.request} placeholder={t('ai.requestPlaceholder')} onChange={event => set({ request: event.target.value })} />

        <div className="sd-ai-ideas" role="group" aria-label={t('ai.ideas')}>
          {IDEAS.map(key => <button key={key} type="button" className="sd-ai-chip" onClick={() => addIdea(key)}>{t(key)}</button>)}
        </div>

        <Toggle label={t('ai.includeCurrent')} checked={state.includeCurrent} onChange={value => set({ includeCurrent: value })} />

        <Segmented label={t('ai.method')} value={connection.method} options={[{ value: 'chat', label: t('ai.method.chat') }, { value: 'api', label: t('ai.method.api') }]} onChange={connection.setMethod} />

        {api ? (
          <>
            <ByokFields ctx={ctx} connection={connection} />
            <div className="sd-css-actions">
              <button id="byok-send-button" type="button" className="sd-button sd-primary sd-full" disabled={connection.sending || !connection.ready} onClick={generate}>{t('ai.byok.send')}</button>
              {connection.sending && <button type="button" className="sd-button sd-full" onClick={connection.cancel}>{t('ai.byok.cancel')}</button>}
            </div>
            {!hasReply && requestStatus}
          </>
        ) : (
          <div className="sd-css-actions">
            <button type="button" className="sd-button sd-primary" style={{ flex: 1 }} onClick={() => void copy(fullPrompt, 'ai.copied')}>{t('ai.copyPrompt')}</button>
            <button type="button" className="sd-button" onClick={() => file.current?.click()}>{t('ai.openFile')}</button>
            <input ref={file} type="file" hidden accept=".json,.jsonc,.css,.md,.txt,application/json,text/css,text/plain,text/markdown" aria-label={t('ai.openFile')} onChange={event => { void readFile(event.target.files?.[0]); event.target.value = '' }} />
          </div>
        )}

        <span className="sd-ai-notice" role="status">{notice ? t(notice) : ''}</span>

        <details className="wb-disclosure">
          <summary>{t('ai.schemaPreview')}</summary>
          <pre className="wb-schema-pre" data-user-content>{fullPrompt}</pre>
        </details>
      </section>

      <section className="wb-card" aria-labelledby="ai-step2">
        <div className="wb-card-head">
          <h3 id="ai-step2" className="wb-step-label">{t('ai.step2Label')}</h3>
          {hasReply && (
            <button type="button" className="sd-button" style={{ minHeight: 24, padding: '2px 8px', fontSize: 11 }} onClick={() => edit({ reply: '', pick: 0 })}>
              {t('ai.clearReply')}
            </button>
          )}
        </div>

        {api ? (
          <details className="wb-disclosure" open={hasReply || undefined}>
            <summary>{t('ai.rawReply')}</summary>
            <div className="wb-disclosure-body">{replyBox}</div>
          </details>
        ) : replyBox}

        {candidates.length > 1 && (
          <div className="sd-ai-pick">
            <span className="sd-label">{t('ai.candidates', { count: candidates.length })}</span>
            <Dropdown theme={ctx.mode} workbench label={t('ai.candidates', { count: candidates.length })} value={String(pick)} options={candidates.map((_, index) => ({ value: String(index), label: candidateLabel(index) }))} onChange={value => edit({ pick: Number(value) })} fullWidth />
          </div>
        )}

        <div className="wb-diag" data-state={diagState} aria-live="polite">
          {diagState === 'idle' && <p>{t('ai.diagIdle')}</p>}

          {diagState === 'valid' && (
            <>
              <div className="wb-diag-title sd-ai-ok" role="status">{t('ai.diagValid')}</div>
              {(packName || packDescription) && (
                <div className="sd-ai-card">
                  {packName && <strong data-user-content>{packName}</strong>}
                  {packDescription && <p data-user-content>{packDescription}</p>}
                </div>
              )}
            </>
          )}

          {diagState === 'warning' && analysis && (
            <>
              <div className="wb-diag-title" role="status">{t('ai.diagWarn', { count: analysis.warnings.length + analysis.fixes.length })}</div>
              {(packName || packDescription) && (
                <div className="sd-ai-card">
                  {packName && <strong data-user-content>{packName}</strong>}
                  {packDescription && <p data-user-content>{packDescription}</p>}
                </div>
              )}
              <details className="wb-disclosure" open>
                <summary>{t('ai.diagWarningsToggle')}</summary>
                <div className="wb-disclosure-body">
                  {analysis.fixes.length > 0 && (
                    <ul className="wb-diag-list">{analysis.fixes.map((fix, index) => <li key={`f-${index}`}>{fixText(t, fix)}</li>)}</ul>
                  )}
                  {analysis.warnings.length > 0 && (
                    <ul className="wb-diag-list">{analysis.warnings.map((warning, index) => <li key={`w-${index}`}>{warningContent(t, warning)}</li>)}</ul>
                  )}
                </div>
              </details>
              {needsFix && (
                <button type="button" className="sd-button sd-full" disabled={api && (connection.sending || !connection.ready)} onClick={() => api ? askForChange(true) : void copy(buildErrorFeedback(t, analysis.problems, ctx.s.language, analysis.warnings), 'ai.copied')}>
                  {t(api ? 'ai.askFix' : 'ai.copyAdvice')}
                </button>
              )}
            </>
          )}

          {diagState === 'error' && (
            <div className="sd-ai-group" data-kind="problem" role="alert">
              <div className="wb-diag-title">{t('ai.diagError')}</div>
              {!analysis ? (
                <p className="sd-ai-problem">{t('ai.nothingFound')}</p>
              ) : (
                <>
                  <ul className="wb-diag-list">
                    {analysis.problems.map((problem, index) => <li key={index}>{problemContent(t, problem, ctx.s.language)}</li>)}
                  </ul>
                  {analysis.warnings.length > 0 && (
                    <details className="wb-disclosure">
                      <summary>{t('ai.diagWarningsToggle')}</summary>
                      <ul className="wb-diag-list">{analysis.warnings.map((warning, index) => <li key={index}>{warningContent(t, warning)}</li>)}</ul>
                    </details>
                  )}
                  <button
                    type="button"
                    className="wb-repair-btn"
                    disabled={api && (connection.sending || !connection.ready)}
                    onClick={() => api ? askForChange(true) : void copy(buildErrorFeedback(t, analysis.problems, ctx.s.language, analysis.warnings), 'ai.copied')}
                  >
                    {t(api ? 'ai.askFix' : 'ai.copyRepair')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {hasReply && requestStatus}
      </section>

      <section ref={result} className="wb-card" aria-labelledby="ai-step3">
        <h3 id="ai-step3" className="wb-step-label">{t('ai.step3Label')}</h3>

        <div className="sd-segmented" role="group" aria-label={t('ai.step3Label')}>
          <button type="button" aria-pressed={!previewing} onClick={fadeOutPreview}>{t('ai.modeActive')}</button>
          <button type="button" aria-pressed={previewing} disabled={!canApply} onClick={showPreview}>{t('ai.modePreview')}</button>
        </div>

        <button type="button" className="sd-button sd-primary sd-full" disabled={!canApply} onClick={apply}>
          {t('ai.applyNow')}
        </button>

        {previewing && <p className="sd-hint">{t('ai.previewHint')}</p>}

        {canRestoreSnapshot && (
          <div className="wb-snap-strip-wrap">
            <span className="sd-label">{t('ai.recentSnapshots')}</span>
            <div className="wb-snap-strip" role="group" aria-label={t('ai.recentSnapshots')}>
              {recentSnapshots.map(snapshot => {
                const time = new Date(snapshot.createdAt).toLocaleTimeString(ctx.s.language, { hour: '2-digit', minute: '2-digit' })
                const label = snapshot.profile.custom.sourcePack?.name || t(`profile.kind.${snapshot.kind}`)
                return (
                  <button
                    key={snapshot.id}
                    type="button"
                    className="wb-snap-chip"
                    title={`${label} (${new Date(snapshot.createdAt).toLocaleString(ctx.s.language)})`}
                    onClick={() => {
                      stopPreview()
                      void storeState.restoreSnapshot(active.meta.id, snapshot.id).then(() => flash('ai.snapshotRestored'))
                    }}
                  >
                    <span className="wb-snap-chip-name" data-user-content={snapshot.profile.custom.sourcePack?.name ? '' : undefined}>{label}</span>
                    <span className="wb-snap-chip-time">{time}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {analysis?.pack && (
          <details className="wb-disclosure" open>
            <summary>{t('ai.moreParts')}</summary>
            <div className="wb-disclosure-body">
              <fieldset className="sd-ai-parts">
                <legend>{t('ai.parts')}</legend>
                {PACK_PARTS.map(part => analysis.parts[part]
                  ? <Toggle key={part} label={t(PART_LABELS[part])} checked={!state.skip[part]} onChange={value => edit({ skip: { ...state.skip, [part]: !value } })} />
                  : <p key={part} className="sd-ai-absent">{t(PART_LABELS[part])} · {t('ai.part.absent')}</p>)}
              </fieldset>

              <div className="sd-ai-refine">
                <label className="sd-label" htmlFor="ai-change">{t('ai.change')}</label>
                <textarea id="ai-change" className="sd-code sd-ai-request" rows={2} value={state.change} placeholder={t('ai.changePlaceholder')} onChange={event => set({ change: event.target.value })} />
                <button type="button" className="sd-button" disabled={!state.change.trim() || connection.sending || (api && !connection.ready)} onClick={() => askForChange(false)}>
                  {t(api ? 'ai.sendChange' : 'ai.copyChange')}
                </button>
                {!api && <p className="sd-hint">{t('ai.changeHint')}</p>}
              </div>
            </div>
          </details>
        )}

        <div className="sd-css-actions" style={{ borderTop: '1px solid var(--wb-border)', paddingTop: 10 }}>
          <button ref={exportButton} type="button" className="sd-button sd-full" onClick={() => { setExcludeCss(false); setExportComplete(false); setExportOpen(true) }}>
            {t('ai.exportTitle')}
          </button>
        </div>
      </section>

      <section className="wb-card" aria-label={t('ai.galleryCard')}>
        <details className="wb-disclosure" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }} open={galleryOpen} onToggle={event => setGalleryOpen(event.currentTarget.open)}>
          <summary>{t('ai.galleryCard')}</summary>
          <div className="wb-disclosure-body">
            <a href="https://zanderh-code.github.io/promptab/docs/" target="_blank" rel="noreferrer">{t('ai.docsReference')}</a>
            {galleryOpen && (
              <Suspense fallback={<p role="status">{t('gallery.loading')}</p>}>
                <Gallery ctx={ctx} profile={active} onSelect={(source, picked) => {
                  if (!picked.pack) return
                  lastAutoPreview.current = `${source}\0${0}`
                  edit({ reply: source, pick: 0, skip: { theme: false, background: false, css: false, layout: false, widgets: false } })
                  showPack(picked.pack, PACK_PARTS.filter(part => picked.parts[part]), 'gallery.invalid')
                }} />
              </Suspense>
            )}
          </div>
        </details>
      </section>

      {exportOpen && <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget) closeExport() }}>
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="theme-export-title" onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); closeExport() }
          if (event.key === 'Tab') {
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled)'))
            if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
            else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
          }
        }}>
          <h3 id="theme-export-title">{t('ai.exportTitle')}</h3>
          <p className="sd-hint">{t('ai.exportAssetsWarning')}</p>
          {active.custom.css.trim() !== '' && <p className="sd-hint">{t('ai.exportCssWarning')}</p>}
          {removedCssDeclarations > 0 && <p className="sd-hint">{t('ai.exportCssRemoved', { count: removedCssDeclarations })}</p>}
          <Toggle label={t('ai.exportExcludeCss')} checked={excludeCss} onChange={setExcludeCss} />
          <div className="sd-css-actions" style={{ marginTop: 12 }}>
            <button ref={cancelExport} type="button" className="sd-button" onClick={closeExport}>{t('ai.exportCancel')}</button>
            <button type="button" className="sd-button" onClick={() => void copyThemeReply()}>{t('ai.copyThemeReply')}</button>
            <button type="button" className="sd-button sd-primary" onClick={downloadTheme}>{t('ai.exportConfirm')}</button>
          </div>
          {exportComplete && <div className="sd-hint"><p>{t('ai.submitGalleryHint')}</p><a href={gallerySubmissionUrl(exportedName)} target="_blank" rel="noreferrer">{t('ai.submitGallery')}</a></div>}
        </div>
      </div>}
    </div>
  )
}
