import { Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react'
import { validateImage } from '../../core/image'
import type { Shortcut, TileLook } from '../../core/model'
import type { ProfileV2 } from '../../core/schema/profile'
import { firstChar } from '../../core/text'
import { toMessageRef, type MessageKey, type Translate } from '../../i18n'
import { ShortcutLink } from '../../widgets/ShortcutGridContent'
import { WebsiteIcon } from '../../widgets/WebsiteIcon'
import { emojis, genericIcons, loadBrands, type BrandIcon } from '../../widgets/iconCatalog'
import '../../i18n/lazy'
import './editor.css'

type Props = {
  shortcut: Shortcut
  /** True when the shortcut is not saved yet, so the dialog reads "Add website" instead of "Edit website". */
  isNew?: boolean
  /** The active profile: its bookmark groups are the add target, and its websites widget sets the preview look. */
  profile?: ProfileV2 | null
  t: Translate
  onChange: (shortcut: Shortcut) => void
  onClose: () => void
  /** The chosen group is handed to the save so a new website lands where the editor says without a move step. */
  onSave: (event: FormEvent<HTMLFormElement>, groupId?: string) => void
  onError: (key: MessageKey) => void
  /** The group the add button was clicked in; an unknown or missing id falls back to the first group. */
  initialGroupId?: string
}

const MAX_ICON_BYTES = 512 * 1024
const MAX_TILE_IMAGE_BYTES = 5 * 1024 * 1024
const SPANS = [['', 'editor.tileNormal'], ['wide', 'editor.tileWide'], ['tall', 'editor.tileTall'], ['large', 'editor.tileLarge']] as const
const POSITIONS = [
  ['top-left', 'settings.posTopLeft'], ['top-center', 'settings.posTop'], ['top-right', 'settings.posTopRight'],
  ['center-left', 'settings.posLeft'], ['center-center', 'settings.posCenter'], ['center-right', 'settings.posRight'],
  ['bottom-left', 'settings.posBottomLeft'], ['bottom-center', 'settings.posBottom'], ['bottom-right', 'settings.posBottomRight'],
] as const

/** Numeric tile settings: [key, label, min, max, step, value shown when unset, unit]. Unset means the widget style decides. */
const TILE_RANGES = [
  ['border', 'editor.tileBorder', 0, 16, 1, 0, 'px'],
  ['iconScale', 'editor.tileIconScale', 0.25, 8, 0.05, 1, '×'],
  ['nameScale', 'editor.tileNameScale', 0.25, 4, 0.05, 1, '×'],
  ['gap', 'editor.tileGap', 0, 5, 0.025, 0.625, 'em'],
  ['rotate', 'editor.tileRotate', -360, 360, 1, 0, '°'],
  ['offsetX', 'editor.tileOffsetX', -20, 20, 0.1, 0, 'em'],
  ['offsetY', 'editor.tileOffsetY', -20, 20, 0.1, 0, 'em'],
] as const
const TILE_FLAGS = [['nameFirst', 'editor.tileNameFirst'], ['hideName', 'editor.tileHideName'], ['hideIcon', 'editor.tileHideIcon']] as const

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not(.visually-hidden), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function ShortcutEditor({ shortcut, isNew = false, profile, t, onChange, onClose, onSave, onError, initialGroupId }: Props) {
  const groups = profile?.bookmarks.groups ?? []
  const bookmarksWidget = profile?.widgets.find(widget => widget.type === 'bookmarks')
  const bookmarkStyle = bookmarksWidget?.type === 'bookmarks' ? bookmarksWidget.props.style ?? 'tile' : 'tile'
  const showUrl = bookmarksWidget?.type === 'bookmarks' && !!bookmarksWidget.props.showUrl
  const iconColor = bookmarksWidget?.type === 'bookmarks' ? bookmarksWidget.props.iconColor ?? 'per-site' : 'per-site'
  const fileInput = useRef<HTMLInputElement>(null)
  const tileInput = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const urlField = useRef<HTMLInputElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const titleId = useId()
  // Focus the address of a new website and the name of a saved one, and give focus back to whatever
  // opened the dialog.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const field = (isNew ? urlField : nameField).current
    field?.focus()
    // Put the caret at the end so typing continues the "https://" draft or the saved text.
    field?.setSelectionRange(field.value.length, field.value.length)
    return () => { if (previous?.isConnected) previous.focus() }
    // Run once per opened dialog; App remounts the editor for each shortcut.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A new shortcut starts as an empty name with the default draft URL; only that state (or a name the user clears) may auto-fill.
  const autoName = useRef(shortcut.name.trim() === '' && shortcut.url === 'https://')
  // Load the name table on demand so it stays out of the startup bundle.
  const suggestName = useRef<((input: string) => string) | null>(null)
  const latest = useRef(shortcut)
  const lastUrl = useRef(shortcut.url)
  latest.current = shortcut
  // File reads finish later: they apply to the shortcut as it is then, and not at all once the dialog closed.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    let active = true
    void import('../../core/siteName').then(module => {
      suggestName.current = module.suggestSiteName
      if (!active || !autoName.current) return
      const suggested = module.suggestSiteName(lastUrl.current)
      if (!suggested) return
      onChange({ ...latest.current, url: lastUrl.current, name: suggested })
    }).catch(() => {})
    return () => { active = false }
  }, [onChange])
  const [localImage, setLocalImage] = useState(shortcut.image)
  const [status, setStatus] = useState<'loading' | 'found' | 'missing'>('missing')
  const [brands, setBrands] = useState<BrandIcon[]>([])
  const [brandError, setBrandError] = useState(false)
  const [query, setQuery] = useState('')
  const [searchActive, setSearchActive] = useState(false)
  // Opened for a shortcut that already has a tile look; after that only the person opens or closes it.
  const [tileOpen, setTileOpen] = useState(() => !!shortcut.tile)
  // Where a new website is saved: the group its add button belongs to, or the first group.
  const [groupId, setGroupId] = useState(() => groups.some(group => group.id === initialGroupId) ? initialGroupId : groups[0]?.id)
  const selected = shortcut.image ? 'upload' : shortcut.iconMode || 'auto'
  useEffect(() => {
    let active = true
    if (selected === 'brand' && searchActive && brands.length === 0) void loadBrands().then(value => { if (active) setBrands(value) }).catch(() => { if (active) setBrandError(true) })
    return () => { active = false }
  }, [selected, searchActive, brands.length])
  function selectIcon(iconMode: 'brand' | 'lucide' | 'emoji', iconName: string, brand?: BrandIcon) {
    const colorMode = iconMode === 'brand' ? shortcut.iconColorMode || 'brand' : shortcut.iconColorMode === 'custom' ? 'custom' : 'accent'
    const next = { ...shortcut, image: undefined, iconMode, iconName, iconColorMode: colorMode }
    if (brand) next.brand = { slug: brand.slug, title: brand.title, path: brand.path, hex: brand.hex }
    else if (iconMode !== 'brand') delete next.brand
    delete next.builtinIcon
    onChange(next)
  }
  const automatic = { ...shortcut, image: undefined, iconMode: 'auto' as const }
  const textIcon = shortcut.icon || firstChar(shortcut.name).toUpperCase() || 'A'

  function changeUrl(url: string) {
    lastUrl.current = url
    const name = autoName.current ? suggestName.current?.(url) ?? '' : ''
    onChange(name ? { ...shortcut, url, name } : { ...shortcut, url })
  }

  function changeName(name: string) {
    autoName.current = name.trim() === ''
    const next = { ...shortcut, name }
    delete next.builtinName
    if (name !== shortcut.name) delete next.builtinGroup
    onChange(next)
  }

  function changeIcon(icon: string) {
    const next = { ...shortcut, icon }
    delete next.builtinIcon
    onChange(next)
  }

  function upload(file?: File) {
    if (!file) return
    try {
      validateImage(file, MAX_ICON_BYTES)
      const reader = new FileReader()
      reader.onload = () => {
        if (!mounted.current) return
        const image = String(reader.result)
        setLocalImage(image)
        const next = { ...latest.current, image }
        delete next.builtinIcon
        onChange(next)
      }
      reader.onerror = () => { if (mounted.current) onError('error.readImage') }
      reader.readAsDataURL(file)
    } catch (error) {
      onError(toMessageRef(error, 'error.readImage').key)
    }
  }

  /** Changes the tile look; a value of `undefined` removes that setting, and an empty look removes the tile. */
  function changeTile(changes: Partial<TileLook>, base: Shortcut = shortcut) {
    const tile: TileLook = { ...base.tile, ...changes }
    for (const key of Object.keys(tile) as (keyof TileLook)[]) if (tile[key] === undefined) delete tile[key]
    const { tile: _previous, ...rest } = base
    onChange(Object.keys(tile).length ? { ...rest, tile } : rest)
  }

  function uploadTileImage(file?: File) {
    if (!file) return
    try {
      validateImage(file, MAX_TILE_IMAGE_BYTES)
      const reader = new FileReader()
      reader.onload = () => { if (mounted.current) changeTile({ image: String(reader.result) }, latest.current) }
      reader.onerror = () => { if (mounted.current) onError('error.readImage') }
      reader.readAsDataURL(file)
    } catch (error) {
      onError(toMessageRef(error, 'error.readImage').key)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    } else if (event.key === 'Tab') {
      const focusable = Array.from(form.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(element => !element.closest('[inert]') && (element.offsetParent !== null || element === document.activeElement))
      if (!focusable.length) return
      if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1)?.focus() }
      else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0].focus() }
    }
    // Keep app-level keyboard shortcuts (E, A, D, Ctrl+Z…) from acting on the page behind the dialog.
    event.stopPropagation()
  }

  const hint = selected === 'upload'
    ? t('editor.uploadHint')
    : selected === 'text'
      ? t('editor.textHint')
      : t(status === 'found' ? 'editor.autoFound' : status === 'loading' ? 'editor.autoLoading' : 'editor.autoMissing')

  // Choosing the brand mode alone stores a slug; the preview shows the automatic icon until a brand is
  // actually picked, so opening the mode never downloads a brand shard (the catalog stays on search focus).
  const previewItem: Shortcut = shortcut.iconMode === 'brand' && !shortcut.brand ? { ...shortcut, iconMode: undefined } : shortcut

  return (
    <div className="modal-backdrop">
      <form ref={form} className="modal shortcut-editor" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={event => onSave(event, isNew ? groupId : undefined)} onKeyDown={onKeyDown}>
        <div className="editor-heading">
          <div>
            <span className="editor-kicker">{t('editor.kicker')}</span>
            <h2 id={titleId}>{t(isNew ? 'shortcuts.add' : 'shortcuts.edit')}</h2>
          </div>
          <button type="button" className="editor-close" onClick={onClose} aria-label={t('common.close')}><X size={20} strokeWidth={1.5} aria-hidden="true" /></button>
        </div>
        <div className={`editor-preview mnt-bookmark-${bookmarkStyle}`} data-show-url={showUrl ? '' : undefined} data-preview-span={shortcut.tile?.span}>
          <span className="editor-preview-label">{t('editor.preview')}</span>
          {/* The real tile renderer, kept out of the tab order and out of the page's navigation. */}
          <div className="editor-preview-stage" inert aria-hidden="true">
            <div className="bookmarks mnt-group">
              <div className="grid">
                <div className="shortcut-wrap">
                  <ShortcutLink item={previewItem} iconColor={iconColor} openInNewTab={false} liftOnHover={false} t={t} onContextMenu={() => {}} />
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="editor-fields">
          <label className="stack">
            {t('editor.url')}
            <input ref={urlField} required inputMode="url" autoComplete="url" value={shortcut.url} placeholder="https://example.com" onChange={event => changeUrl(event.target.value)} />
          </label>
          <label className="stack">
            {t('editor.name')}
            <input ref={nameField} required value={shortcut.name} placeholder={t('editor.namePlaceholder')} onChange={event => changeName(event.target.value)} />
          </label>
          {isNew && groups.length > 0 && (
            <label className="stack">
              {t('editor.group')}
              <select value={groupId ?? groups[0]?.id ?? ''} onChange={event => setGroupId(event.target.value)}>
                {groups.map(group => <option key={group.id} value={group.id}>{group.builtinName === 'quick-links' ? t('builtin.quickLinks') : group.name}</option>)}
              </select>
            </label>
          )}
        </div>
        <fieldset className="icon-choices">
          <legend>{t('editor.chooseIcon')}</legend>
          <div className="icon-choice-grid">
            <button type="button" className={'icon-choice ' + (selected === 'auto' ? 'selected' : '')} aria-pressed={selected === 'auto'} onClick={() => { const next = { ...shortcut, image: undefined, iconMode: 'auto' as const }; delete next.builtinIcon; onChange(next) }}>
              <span className="icon-choice-preview auto-preview"><WebsiteIcon shortcut={automatic} onStatus={setStatus} /></span>
              <span>{t('editor.iconAuto')}</span>
            </button>
            <button type="button" className={'icon-choice ' + (selected === 'text' ? 'selected' : '')} aria-pressed={selected === 'text'} onClick={() => { const next = { ...shortcut, image: undefined, iconMode: 'text' as const }; delete next.builtinIcon; onChange(next) }}>
              <span className="icon-choice-preview text-preview" style={{ '--tile': shortcut.color } as CSSProperties}>{textIcon}</span>
              <span>{t('editor.iconText')}</span>
            </button>
            <button type="button" className={'icon-choice ' + (selected === 'upload' ? 'selected' : '')} aria-pressed={selected === 'upload'} onClick={() => { if (localImage) { const next = { ...shortcut, image: localImage }; delete next.builtinIcon; onChange(next) } else fileInput.current?.click() }}>
              <span className="icon-choice-preview upload-preview">{localImage ? <img src={localImage} alt="" /> : <Plus size={24} strokeWidth={1.5} aria-hidden="true" />}</span>
              <span>{t('editor.iconUpload')}</span>
            </button>
            {(['brand', 'lucide', 'emoji'] as const).map(mode => <button key={mode} type="button" className={'icon-choice ' + (selected === mode ? 'selected' : '')} aria-pressed={selected === mode} onClick={() => selectIcon(mode, mode === 'brand' ? 'github' : mode === 'lucide' ? 'globe' : '🌐')}>
              <span className="icon-choice-preview auto-preview">{mode === 'brand' ? '◇' : mode === 'lucide' ? '✧' : '🌐'}</span>
              <span>{mode === 'brand' ? t('editor.iconBrand') : mode === 'lucide' ? t('editor.iconLucide') : t('editor.iconEmoji')}</span>
            </button>)}
          </div>
          <input ref={fileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { upload(event.target.files?.[0]); event.target.value = '' }} />
          <p className="icon-hint">{hint}</p>
          {selected === 'upload' && <button type="button" className="editor-link" onClick={() => fileInput.current?.click()}>{t('editor.changeImage')}</button>}
        </fieldset>
        {selected === 'brand' && <div className="icon-picker">
          <label className="stack">{t('editor.searchBrands')}<input value={query} onFocus={() => setSearchActive(true)} onChange={event => { setQuery(event.target.value); setSearchActive(true) }} /></label>
          {brandError ? <p>{t('editor.brandError')}</p> : !searchActive ? null : !brands.length ? <p>{t('editor.brandLoading')}</p> : <div className="icon-picker-results">
            {brands.filter(brand => `${brand.title} ${brand.slug}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 60).map(brand => <button type="button" key={brand.slug} aria-label={brand.title} aria-pressed={shortcut.iconName === brand.slug} onClick={() => selectIcon('brand', brand.slug, brand)}><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={brand.path} /></svg><span>{brand.title}</span></button>)}
          </div>}
        </div>}
        {selected === 'lucide' && <div className="icon-picker-results">{Object.entries(genericIcons).map(([name, Icon]) => <button type="button" key={name} aria-label={name} aria-pressed={shortcut.iconName === name} onClick={() => selectIcon('lucide', name)}><Icon size={24} aria-hidden="true" /><span>{name}</span></button>)}</div>}
        {selected === 'emoji' && <div className="icon-picker-results">{emojis.map(emoji => <button type="button" key={emoji} aria-label={emoji} aria-pressed={shortcut.iconName === emoji} onClick={() => selectIcon('emoji', emoji)}>{emoji}</button>)}<label className="stack">{t('editor.iconEmoji')}<input value={shortcut.iconName || ''} onChange={event => selectIcon('emoji', event.target.value)} /></label></div>}
        {(selected === 'brand' || selected === 'lucide') && <div className="text-icon-controls"><label>{t('editor.iconColor')}<select value={shortcut.iconColorMode || (selected === 'brand' ? 'brand' : 'accent')} onChange={event => onChange({ ...shortcut, iconColorMode: event.target.value as 'brand' | 'accent' | 'custom' })}>{selected === 'brand' && <option value="brand">{t('editor.colorBrand')}</option>}<option value="accent">{t('editor.colorAccent')}</option><option value="custom">{t('editor.colorCustom')}</option></select></label>{shortcut.iconColorMode === 'custom' && <input aria-label={t('editor.colorCustom')} type="color" value={shortcut.color} onChange={event => onChange({ ...shortcut, color: event.target.value })} />}</div>}
        {selected === 'text' && (
          <div className="text-icon-controls">
            <label className="stack">
              {t('editor.iconText')}
              <input maxLength={8} value={shortcut.icon} placeholder={shortcut.name.slice(0, 1)} onChange={event => changeIcon(event.target.value)} />
            </label>
            <label>
              {t('editor.iconColor')}
              <input type="color" value={shortcut.color} onChange={event => onChange({ ...shortcut, color: event.target.value })} />
            </label>
          </div>
        )}
        <details className="tile-controls" open={tileOpen} onToggle={event => setTileOpen(event.currentTarget.open)}>
          <summary>{t('editor.tile')}</summary>
          <div className="tile-controls-grid">
            <label className="stack">{t('editor.tileSize')}<select value={shortcut.tile?.span ?? ''} onChange={event => changeTile({ span: (event.target.value || undefined) as TileLook['span'] })}>{SPANS.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
            <label className="stack">{t('editor.tileAlign')}<select value={shortcut.tile?.align ?? 'center-center'} onChange={event => changeTile({ align: event.target.value === 'center-center' ? undefined : event.target.value as TileLook['align'] })}>{POSITIONS.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
            <label className="tile-color"><input type="checkbox" checked={!!shortcut.tile?.background} onChange={event => changeTile({ background: event.target.checked ? shortcut.color : undefined })} />{t('editor.tileBackground')}{shortcut.tile?.background && <input type="color" aria-label={t('editor.tileBackground')} value={shortcut.tile.background} onChange={event => changeTile({ background: event.target.value })} />}</label>
            <label className="tile-color"><input type="checkbox" checked={!!shortcut.tile?.accent} onChange={event => changeTile({ accent: event.target.checked ? shortcut.color : undefined })} />{t('editor.tileAccent')}{shortcut.tile?.accent && <input type="color" aria-label={t('editor.tileAccent')} value={shortcut.tile.accent} onChange={event => changeTile({ accent: event.target.value })} />}</label>
            <label className="stack">{t('editor.tileOpacity')} {shortcut.tile?.opacity ?? 100}%<input type="range" min={0} max={100} value={shortcut.tile?.opacity ?? 100} onChange={event => changeTile({ opacity: Number(event.target.value) === 100 ? undefined : Number(event.target.value) })} /></label>
            <div className="stack tile-image">
              <span>{t('editor.tileImage')}</span>
              <span className="tile-image-actions">
                {shortcut.tile?.image && <img src={shortcut.tile.image} alt="" />}
                <button type="button" className="editor-link" onClick={() => tileInput.current?.click()}>{t('editor.tileImageChoose')}</button>
                {shortcut.tile?.image && <button type="button" className="editor-link" onClick={() => changeTile({ image: undefined, imageOpacity: undefined })}>{t('editor.tileImageRemove')}</button>}
              </span>
              <input ref={tileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('editor.tileImage')} onChange={event => { uploadTileImage(event.target.files?.[0]); event.target.value = '' }} />
            </div>
            <label className="stack">{t('editor.tileDirection')}<select value={shortcut.tile?.direction ?? ''} onChange={event => changeTile({ direction: (event.target.value || undefined) as TileLook['direction'] })}><option value="">{t('editor.tileDefault')}</option><option value="vertical">{t('editor.tileVertical')}</option><option value="horizontal">{t('editor.tileHorizontal')}</option></select></label>
            {TILE_FLAGS.map(([key, label]) => <label key={key} className="tile-color"><input type="checkbox" checked={!!shortcut.tile?.[key]} onChange={event => changeTile({ [key]: event.target.checked || undefined })} />{t(label)}</label>)}
            {TILE_RANGES.map(([key, label, min, max, step, fallback, unit]) => {
              const value = shortcut.tile?.[key]
              return (
                <div key={key} className="stack tile-range">
                  <span className="tile-range-head">{t(label)} {value === undefined ? t('editor.tileDefault') : `${value}${unit}`}{value !== undefined && <button type="button" className="editor-link" aria-label={t('editor.tileResetNamed', { name: t(label) })} onClick={() => changeTile({ [key]: undefined })}>{t('editor.tileReset')}</button>}</span>
                  <input type="range" aria-label={t(label)} min={min} max={max} step={step} value={value ?? fallback} onChange={event => changeTile({ [key]: Number(event.target.value) })} />
                </div>
              )
            })}
            {shortcut.tile?.image && <label className="stack">{t('editor.tileImageOpacity')} {shortcut.tile.imageOpacity ?? 100}%<input type="range" min={0} max={100} value={shortcut.tile.imageOpacity ?? 100} onChange={event => changeTile({ imageOpacity: Number(event.target.value) })} /></label>}
          </div>
          <p className="icon-hint">{t('editor.tileHint')}</p>
        </details>
        <div className="editor-actions">
          <button type="button" className="editor-cancel" onClick={onClose}>{t('common.cancel')}</button>
          <button className="primary">{t('editor.save')}</button>
        </div>
      </form>
    </div>
  )
}
