import { Plus, Trash2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import type { Settings } from '../../../core/model'
import { finishShortcut } from '../../../core/shortcut'
import type { MessageKey } from '../../../i18n'
import { RangeField, Row, Segmented, Toggle } from '../controls'
import { Highlighted } from '../searchHighlight'
import { bookmarkDefaults, layoutDefaults } from '../rowDefaults'
import { Select, touch, type Ctx, type Item } from './shared'
import '../../../i18n/lazy'

function hostLabel(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

function ShortcutsDirectManager({ ctx }: { ctx: Ctx }) {
  const { t, s, patch, onError } = ctx
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [invalid, setInvalid] = useState(false)
  const nameId = useId()
  const urlId = useId()

  const addShortcut = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const shortcut = finishShortcut({ id: crypto.randomUUID(), name, url, color: '#90d5cd', icon: '' })
    if (!shortcut) {
      setInvalid(true)
      onError({ key: 'error.shortcutInvalid' })
      return
    }
    patch({ shortcuts: [...s.shortcuts, shortcut] })
    setName('')
    setUrl('')
    setInvalid(false)
  }

  return (
    <div className="wb-shortcuts-manager">
      {s.shortcuts.length > 0 && (
        <ul className="wb-shortcuts-list">
          {s.shortcuts.map(item => {
            const host = hostLabel(item.url)
            const displayName = item.name || host
            return (
              <li key={item.id} className="wb-shortcut-row">
                <div className="wb-shortcut-meta">
                  <strong data-user-content>{displayName}</strong>
                  <span data-user-content>{host}</span>
                </div>
                <button
                  type="button"
                  className="sd-icon-button wb-shortcut-del"
                  aria-label={t('shortcuts.deleteNamed', { name: displayName })}
                  title={t('shortcuts.delete')}
                  onClick={() => patch({ shortcuts: s.shortcuts.filter(entry => entry.id !== item.id) })}
                >
                  <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <form id="form-add-shortcut" className="wb-shortcut-form" onSubmit={addShortcut}>
        <div className="wb-shortcut-fields">
          <label className="wb-shortcut-field" htmlFor={nameId}>
            <span>{t('editor.name')}</span>
            <input
              id={nameId}
              className="sd-input"
              value={name}
              placeholder={t('editor.namePlaceholder')}
              onChange={event => { setName(event.target.value); setInvalid(false) }}
            />
          </label>
          <label className="wb-shortcut-field" htmlFor={urlId}>
            <span>{t('editor.url')}</span>
            <input
              id={urlId}
              className="sd-input"
              type="text"
              inputMode="url"
              value={url}
              placeholder="https://example.com"
              aria-invalid={invalid || undefined}
              onChange={event => { setUrl(event.target.value); setInvalid(false) }}
            />
          </label>
        </div>
        {invalid && <small role="alert" className="wb-shortcut-error">{t('error.shortcutInvalid')}</small>}
        <button type="submit" className="sd-button sd-primary sd-full">
          <Plus size={14} strokeWidth={2} aria-hidden="true" />
          <span>{t('shortcuts.add')}</span>
        </button>
      </form>
    </div>
  )
}

export function shortcutsItems(ctx: Ctx): Item[] {
  const { t, s, profile, change, patch } = ctx
  const defaults = ctx.defaults ? bookmarkDefaults(ctx.defaults) : null
  const lDefaults = ctx.defaults ? layoutDefaults(ctx.defaults) : null
  const resetLabel = (label: MessageKey) => t('settings.resetRow', { label: t(label) })
  const styles = [['tile', 'settings.bookmarkTile'], ['list', 'settings.bookmarkList'], ['minimal', 'settings.bookmarkMinimal'], ['card', 'settings.bookmarkCard'], ['icon-only', 'settings.bookmarkIconOnly'], ['block', 'settings.bookmarkBlock']] as const
  const items: Item[] = [
    { id: 'shortcuts', keys: ['settings.shortcuts', 'settings.shortcutsHint'], node: <div className="sd-note"><p><Highlighted text={t('settings.shortcutsHint')} /></p><p><Highlighted text={t(s.shortcuts.length === 1 ? 'settings.shortcutsCountOne' : 'settings.shortcutsCount', { count: s.shortcuts.length })} /></p></div> },
    { id: 'shortcuts-manager', keys: ['shortcuts.add', 'shortcuts.delete', 'editor.name', 'editor.url'], node: <ShortcutsDirectManager ctx={ctx} /> },
    { id: 'edit-websites', keys: ['settings.editWebsites'], node: <button type="button" className="sd-button sd-full" onClick={() => ctx.onEnterEditMode?.()}>{t('settings.editWebsites')}</button> },
    { id: 'icon-size', keys: ['settings.iconSize'], node: <RangeField t={t} label={t('settings.iconSize')} value={s.iconSize} min={40} max={120} unit="px" changed={!!lDefaults && s.iconSize !== lDefaults.iconSize} onReset={lDefaults ? () => patch({ iconSize: lDefaults.iconSize }) : undefined} resetLabel={resetLabel('settings.iconSize')} onChange={iconSize => patch({ iconSize })} /> },
    {
      id: 'icon-shape',
      keys: ['settings.iconShape', 'settings.shapeCircle', 'settings.shapeRounded', 'settings.shapeSquare'],
      node: (
        <Row label={t('settings.iconShape')} stack changed={!!lDefaults && s.iconShape !== lDefaults.iconShape} onReset={lDefaults ? () => patch({ iconShape: lDefaults.iconShape as Settings['iconShape'] }) : undefined} resetLabel={resetLabel('settings.iconShape')}>
          <Segmented label={t('settings.iconShape')} value={s.iconShape} onChange={iconShape => patch({ iconShape })}
            options={[{ value: 'circle', label: t('settings.shapeCircle') }, { value: 'rounded', label: t('settings.shapeRounded') }, { value: 'square', label: t('settings.shapeSquare') }]} />
        </Row>
      ),
    },
  ]
  const bookmarksWidgets = profile.widgets.filter(widget => widget.type === 'bookmarks')
  if (bookmarksWidgets.length === 0) {
    const columnsDefault = defaults?.maxColumns
    items.push({
      id: 'columns',
      keys: ['settings.columns'],
      node: <RangeField t={t} label={t('settings.columns')} hint={t('settings.hint.maxColumns')} value={s.columns} min={2} max={10} changed={columnsDefault !== undefined && s.columns !== columnsDefault} onReset={columnsDefault !== undefined ? () => patch({ columns: columnsDefault }) : undefined} resetLabel={resetLabel('settings.columns')} onChange={columns => patch({ columns })} />,
    })
  }
  for (const widget of bookmarksWidgets) {
    const patchWidget = (updates: Record<string, unknown>) => change(current => touch({ ...current, widgets: current.widgets.map(item => item.id === widget.id ? { ...item, props: { ...item.props, ...updates } } : item) as typeof current.widgets }))
    const row = (key: string, keys: MessageKey[], node: Item['node']) => items.push({ id: `${widget.id}-${key}`, keys, node })
    const columnsDefault = defaults?.maxColumns
    row('columns', ['settings.columns'], <RangeField t={t} label={t('settings.columns')} hint={t('settings.hint.maxColumns')} value={widget.props.maxColumns ?? s.columns} min={2} max={10} step={1} changed={columnsDefault !== undefined && (widget.props.maxColumns ?? s.columns) !== columnsDefault} onReset={columnsDefault !== undefined ? () => patchWidget({ maxColumns: columnsDefault }) : undefined} resetLabel={resetLabel('settings.columns')} onChange={maxColumns => patchWidget({ maxColumns })} />)
    row('style', ['settings.bookmarkStyle', ...styles.map(([, key]) => key)], <Row label={t('settings.bookmarkStyle')} changed={!!defaults && (widget.props.style ?? 'tile') !== defaults.style} onReset={defaults ? () => patchWidget({ style: defaults.style }) : undefined} resetLabel={resetLabel('settings.bookmarkStyle')}><Select ctx={ctx} label={t('settings.bookmarkStyle')} value={widget.props.style ?? 'tile'} options={styles.map(([value, key]) => ({ value, label: t(key) }))} onChange={style => patchWidget({ style })} /></Row>)
    row('source', ['settings.bookmarkSource', 'settings.bookmarkAll'], <Row label={t('settings.bookmarkSource')} changed={!!defaults && (widget.props.source ?? 'all') !== defaults.source} onReset={defaults ? () => patchWidget({ source: defaults.source }) : undefined} resetLabel={resetLabel('settings.bookmarkSource')}><Select ctx={ctx} label={t('settings.bookmarkSource')} value={widget.props.source ?? 'all'} options={[{ value: 'all', label: t('settings.bookmarkAll') }, ...profile.bookmarks.groups.map(group => ({ value: group.id, label: group.builtinName ? t('builtin.quickLinks') : group.name }))]} onChange={source => patchWidget({ source })} /></Row>)
    row('titles', ['settings.bookmarkTitles'], <Toggle label={t('settings.bookmarkTitles')} checked={widget.props.showGroupTitles !== false} changed={!!defaults && (widget.props.showGroupTitles !== false) !== defaults.showGroupTitles} onReset={defaults ? () => patchWidget({ showGroupTitles: defaults.showGroupTitles }) : undefined} resetLabel={resetLabel('settings.bookmarkTitles')} onChange={showGroupTitles => patchWidget({ showGroupTitles })} />)
    row('sections', ['settings.bookmarkSections'], <Toggle label={t('settings.bookmarkSections')} checked={widget.props.groupDisplay === 'sections'} changed={!!defaults && widget.props.groupDisplay === 'sections'} onReset={defaults ? () => patchWidget({ groupDisplay: undefined }) : undefined} resetLabel={resetLabel('settings.bookmarkSections')} onChange={sections => patchWidget({ groupDisplay: sections ? 'sections' : undefined })} />)
    row('open-all', ['settings.bookmarkOpenAll'], <Toggle label={t('settings.bookmarkOpenAll')} checked={widget.props.openAll === true} changed={!!defaults && widget.props.openAll === true} onReset={defaults ? () => patchWidget({ openAll: undefined }) : undefined} resetLabel={resetLabel('settings.bookmarkOpenAll')} onChange={openAll => patchWidget({ openAll: openAll || undefined })} />)
    row('icon-color', ['settings.bookmarkIconAccent'], <Toggle label={t('settings.bookmarkIconAccent')} checked={widget.props.iconColor === 'accent'} changed={!!defaults && (widget.props.iconColor === 'accent') !== (defaults.iconColor === 'accent')} onReset={defaults ? () => patchWidget({ iconColor: defaults.iconColor }) : undefined} resetLabel={resetLabel('settings.bookmarkIconAccent')} onChange={enabled => patchWidget({ iconColor: enabled ? 'accent' : 'per-site' })} />)
    row('show-url', ['settings.bookmarkShowUrl'], <Toggle label={t('settings.bookmarkShowUrl')} checked={widget.props.showUrl === true} changed={!!defaults && (widget.props.showUrl === true) !== defaults.showUrl} onReset={defaults ? () => patchWidget({ showUrl: defaults.showUrl }) : undefined} resetLabel={resetLabel('settings.bookmarkShowUrl')} onChange={showUrl => patchWidget({ showUrl })} />)
  }
  items.push(
    { id: 'shortcuts-new-tab', keys: ['settings.openShortcutsNewTab'], node: <Toggle label={t('settings.openShortcutsNewTab')} checked={profile.prefs.openShortcutsInNewTab} onChange={openShortcutsInNewTab => change(p => touch({ ...p, prefs: { ...p.prefs, openShortcutsInNewTab } }))} /> },
    { id: 'lift-hover', keys: ['settings.liftHover'], node: <Toggle label={t('settings.liftHover')} checked={profile.prefs.liftOnHover} onChange={liftOnHover => change(p => touch({ ...p, prefs: { ...p.prefs, liftOnHover } }))} /> },
  )
  return items
}
