import '../../../i18n/ai'
import '../../../i18n/lazy'
import { lazy, Suspense, useEffect, useState } from 'react'
const AiWorkbench = lazy(() => import('../AiWorkbench').then(m => ({ default: m.AiWorkbench })))
const CssEditor = lazy(() => import('../CssEditor').then(m => ({ default: m.CssEditor })))
import type { Ctx, Item } from './shared'

function CollapsibleCssCard({ ctx }: { ctx: Ctx }) {
  const { t, profile, safe, initialAnchor, searching } = ctx
  const [open, setOpen] = useState(() => initialAnchor === 'style')
  useEffect(() => {
    if (initialAnchor === 'style') setOpen(true)
  }, [initialAnchor])
  const expanded = searching || open
  const statusLabel = safe ? t('wb.safeMode') : profile.custom.cssEnabled ? t('css.applied') : t('css.disabled')
  return (
    <section className="wb-card" data-anchor="style" aria-label={t('ai.cssCard')}>
      <details
        className="wb-disclosure"
        style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}
        open={expanded}
        onToggle={event => { if (!searching) setOpen(event.currentTarget.open) }}
      >
        <summary>
          <span>{t('ai.cssCard')}</span>
          <span className={`wb-badge ${safe ? 'is-warn' : profile.custom.cssEnabled ? 'is-ok' : ''}`}>{statusLabel}</span>
        </summary>
        <div className="wb-disclosure-body">
          {expanded && (
            <Suspense fallback={<p role="status">{t('wb.loading')}</p>}>
              <CssEditor key={profile.meta.id} ctx={ctx} safeMode={safe} />
            </Suspense>
          )}
        </div>
      </details>
    </section>
  )
}

export function aiItems(ctx: Ctx): Item[] {
  return [
    {
      id: 'ai',
      keys: ['ai.title', 'ai.intro', 'ai.copyPrompt', 'ai.reply', 'ai.copyRepair', 'ai.preview', 'ai.apply'],
      words: ['ai', 'prompt', 'chatgpt', 'claude', 'gemini', 'deepseek', '主题包'],
      node: <Suspense fallback={<p role="status">{ctx.t('wb.loading')}</p>}><AiWorkbench ctx={ctx} /></Suspense>,
    },
    {
      id: 'css',
      keys: ['css.title', 'css.hint', 'css.enable', 'css.editor', 'ai.cssCard'],
      words: ['css', 'style'],
      node: <CollapsibleCssCard ctx={ctx} />,
    },
  ]
}
