import { useEffect, useState } from 'react'
import { applyPack } from '../../core/ai/merge'
import type { SavedTheme } from '../../core/themes/library'
import { MAX_SAVED_THEMES } from '../../core/themes/limits'
import { createAppThemeLibrary } from '../../app/useSettings'
import { useConfirm } from './ConfirmDialog'
import type { Ctx } from './rows/shared'
import { downloadJson } from '../../ui/download'
import '../../i18n/lazy'

export function MyThemes({ ctx }: { ctx: Ctx }) {
  const [themes, setThemes] = useState<SavedTheme[]>([])
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<{ mode: 'save' } | { mode: 'rename'; id: string } | null>(null)
  const [nameInput, setNameInput] = useState('')
  const { confirm, dialog } = useConfirm()
  const library = createAppThemeLibrary()
  const refresh = () => library.read().then(setThemes).catch(() => ctx.onError({ key: 'error.loadSettings' }))
  useEffect(() => { void refresh() }, [])

  function openSave() {
    setNameInput(ctx.profile.custom.sourcePack?.name ?? ctx.profile.meta.name)
    setDraft({ mode: 'save' })
  }

  function openRename(theme: SavedTheme) {
    setNameInput(theme.name)
    setDraft({ mode: 'rename', id: theme.id })
  }

  async function submitDraft(event: React.FormEvent) {
    event.preventDefault()
    if (!draft) return
    const name = nameInput.trim()
    if (!name) return
    const current = draft
    setDraft(null)
    if (current.mode === 'save') {
      setBusy(true)
      try { await library.save(ctx.profile, name); await refresh() }
      catch { ctx.onError({ key: 'themes.saveFailed' }) }
      finally { setBusy(false) }
      return
    }
    try { await library.rename(current.id, name); await refresh() }
    catch { ctx.onError({ key: 'themes.saveFailed' }) }
  }

  async function remove(theme: SavedTheme) {
    if (!(await confirm({ title: ctx.t('themes.deleteConfirm', { name: theme.name }), confirmLabel: ctx.t('themes.delete'), cancelLabel: ctx.t('common.cancel'), danger: true }))) return
    try { await library.remove(theme.id); await refresh() }
    catch { ctx.onError({ key: 'themes.saveFailed' }) }
  }

  function apply(theme: SavedTheme) {
    try { ctx.store.getState().setPreview(ctx.profile.meta.id, applyPack(ctx.profile, theme.pack), theme.name) }
    catch { ctx.onError({ key: 'error.saveSettings' }) }
  }

  function exportTheme(theme: SavedTheme) {
    const slug = theme.name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'theme'
    downloadJson(theme.pack, `${slug}.theme-pack.json`)
  }

  return <section className="sd-theme-library" aria-labelledby="my-themes-title">
    <h3 id="my-themes-title">{ctx.t('themes.title')}</h3>
    <button type="button" className="sd-button" disabled={busy || themes.length >= MAX_SAVED_THEMES} onClick={openSave}>{ctx.t('themes.saveCurrent')}</button>
    {draft && (
      <form className="wb-inline-edit" onSubmit={event => void submitDraft(event)}>
        <input
          className="sd-input"
          autoFocus
          maxLength={60}
          aria-label={ctx.t(draft.mode === 'save' ? 'themes.namePrompt' : 'themes.renamePrompt')}
          placeholder={ctx.t(draft.mode === 'save' ? 'themes.namePrompt' : 'themes.renamePrompt')}
          value={nameInput}
          onChange={event => setNameInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setDraft(null)
            }
          }}
        />
        <div className="wb-inline-actions">
          <button type="button" className="sd-button" onClick={() => setDraft(null)}>{ctx.t('common.cancel')}</button>
          <button type="submit" className="sd-button sd-primary" disabled={!nameInput.trim()}>{ctx.t('groups.save')}</button>
        </div>
      </form>
    )}
    <p className="sd-hint">{ctx.t('themes.count', { count: themes.length, max: MAX_SAVED_THEMES })}</p>
    <ul>{themes.map(theme => <li key={theme.id}>
      <strong>{theme.name}</strong>
      <div className="sd-css-actions">
        <button type="button" className="sd-button" onClick={() => apply(theme)}>{ctx.t('themes.apply')}</button>
        <button type="button" className="sd-button" onClick={() => openRename(theme)}>{ctx.t('themes.rename')}</button>
        <button type="button" className="sd-button" onClick={() => void remove(theme)}>{ctx.t('themes.delete')}</button>
        <button type="button" className="sd-button" onClick={() => exportTheme(theme)}>{ctx.t('themes.export')}</button>
      </div>
    </li>)}</ul>
    {dialog}
  </section>
}
