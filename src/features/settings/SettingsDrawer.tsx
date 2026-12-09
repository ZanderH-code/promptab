import { ChevronsRight, Download, Search, SearchX, Shield, Undo2, X } from 'lucide-react'
import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import type { StoreApi } from 'zustand/vanilla'
import { detectTemplate } from '../../core/layout/profile'
import type { Settings } from '../../core/model'
import type { ProfileV2 } from '../../core/schema/profile'
import type { MessageKey, MessageRef, Translate } from '../../i18n'
import type { ChangeKind } from '../../store/history'
import type { ProfileStore } from '../../store/profile'
import '../../styles/settings.css'
import { SearchTermsContext } from './searchHighlight'
import { TABS, itemsFor, type Ctx, type Item, type TabId } from './rows'
import { TEMPLATE_LABELS } from './rows/layout'
import { defaultProfile } from './sectionDefaults'
import '../../i18n/ai'
import '../../i18n/lazy'

type Props = {
  store: StoreApi<ProfileStore>
  settings: Settings
  /** The active profile, including the v2 fields the legacy `settings` projection lacks. */
  profile: ProfileV2
  t: Translate
  onPatch: (changes: Partial<Settings>) => void
  /** Applies an edit to the active profile (one undoable change). */
  onProfileChange: (update: (profile: ProfileV2) => ProfileV2, kind?: ChangeKind) => void
  onClose: () => void
  onWallpaperFile: (file?: File) => void
  onWallpaperFiles: (files: File[]) => void
  onWallpaperVideoFile: (file?: File) => void
  onWallpaperRemove: () => void
  onReset: () => void
  onError: (error: MessageRef) => void
  wallpaperUrl?: string
  initialSection?: string
  /** A backup file picked from the onboarding card; the restore card previews it. */
  restoreFile?: File
  sectionRequest?: number
  safeMode?: boolean
  collapsed?: boolean
  undoCount?: number
  workbenchWidth?: number
  onWorkbenchWidthChange?: (width: number) => void
  onWorkbenchResizingChange?: (resizing: boolean) => void
  onUndo?: () => void
  onQuickBackup?: () => void
  onCopyBackup?: () => Promise<void>
  onToggleSafeMode?: () => void
  onApplyPreview?: () => void
}

const TAB_LABELS: Record<TabId, MessageKey> = {
  ai: 'wb.tab.ai',
  canvas: 'wb.tab.canvas',
  backup: 'wb.tab.backup',
}

const LEGACY_TABS: Record<string, TabId> = {
  ai: 'ai',
  style: 'ai',
  appearance: 'canvas',
  background: 'canvas',
  layout: 'canvas',
  fonts: 'canvas',
  widgets: 'canvas',
  shortcuts: 'canvas',
  search: 'canvas',
  'wallpaper-settings': 'canvas',
  'component-settings': 'canvas',
  'search-settings': 'canvas',
  data: 'backup',
  'data-settings': 'backup',
  backup: 'backup',
  about: 'backup',
}

const SECTION_ANCHORS: Record<string, string> = {
  style: 'style',
  layout: 'layout',
  fonts: 'fonts',
  appearance: 'appearance',
  background: 'background',
  'wallpaper-settings': 'background',
  shortcuts: 'shortcuts',
  widgets: 'widgets',
  'component-settings': 'widgets',
  search: 'search',
  'search-settings': 'search',
  data: 'data',
  'data-settings': 'data',
  backup: 'safety',
  about: 'about',
}

const WB_MIN_WIDTH = 360
const WB_MAX_WIDTH = 560
const WB_DEFAULT_WIDTH = 430
const clampWorkbenchWidth = (width: number) => Math.min(WB_MAX_WIDTH, Math.max(WB_MIN_WIDTH, Math.round(width)))

const WIDE_QUERY = '(min-width: 1024px)'
const subscribeWide = (onChange: () => void) => {
  if (typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(WIDE_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
const isWide = () => typeof window.matchMedia === 'function' && window.matchMedia(WIDE_QUERY).matches

export function initialTab(section?: string): TabId {
  if (!section) return 'ai'
  if ((TABS as readonly string[]).includes(section)) return section as TabId
  return LEGACY_TABS[section] ?? 'ai'
}

/** Every term must appear in the haystack of localized labels, option names and the section name. */
export function matches(haystack: string, query: string): boolean {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const text = haystack.toLocaleLowerCase()
  return terms.every(term => text.includes(term))
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), details > summary:first-of-type, [tabindex]:not([tabindex="-1"])'

/** A control inside a closed disclosure is not reachable by Tab; only the disclosure's own summary is. */
const inClosedDisclosure = (element: HTMLElement) => {
  const closed = element.closest('details:not([open])')
  if (!closed) return false
  if (element.tagName === 'SUMMARY' && element.parentElement === closed) return !!closed.parentElement?.closest('details:not([open])')
  return true
}

export function SettingsDrawer({
  store,
  settings: s,
  profile,
  t,
  onPatch,
  onProfileChange,
  onClose,
  onWallpaperFile,
  onWallpaperFiles,
  onWallpaperVideoFile,
  onWallpaperRemove,
  onReset,
  onError,
  wallpaperUrl,
  initialSection,
  restoreFile,
  sectionRequest = 0,
  safeMode = false,
  collapsed = false,
  undoCount = 0,
  workbenchWidth = WB_DEFAULT_WIDTH,
  onWorkbenchWidthChange,
  onWorkbenchResizingChange,
  onUndo,
  onQuickBackup,
  onCopyBackup,
  onToggleSafeMode,
  onApplyPreview = () => {},
}: Props) {
  const [tab, setTab] = useState<TabId>(() => initialTab(initialSection))
  const [query, setQuery] = useState('')
  const [layoutDrafts, setLayoutDrafts] = useState<NonNullable<Ctx['layoutDrafts']>>({})
  const [movedWidgets, setMovedWidgets] = useState<string[]>([])
  const [widgetCards, setWidgetCards] = useState<Record<string, boolean>>({})
  const [defaultsProfile, setDefaultsProfile] = useState<ProfileV2 | null>(null)
  const gridSignature = (value: ProfileV2) => JSON.stringify([value.meta.id, value.layout.areas, value.layout.columns, value.layout.rows, value.layout.breakpoints])
  const currentGrid = gridSignature(profile)
  const previousGrid = useRef(currentGrid)
  const ownGrid = useRef<string | null>(null)
  useEffect(() => {
    if (previousGrid.current !== currentGrid) {
      if (ownGrid.current !== currentGrid) { setLayoutDrafts({}); setMovedWidgets([]) }
      previousGrid.current = currentGrid
      ownGrid.current = null
    }
  }, [currentGrid])

  const drawer = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const uid = useId()
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false)
  const searching = query.trim() !== ''
  const terms = useMemo(() => query.toLocaleLowerCase().split(/\s+/).filter(Boolean), [query])

  const matchReason = (item: Item, section: TabId) => {
    const keyText = item.keys.map(key => t(key)).join(' ').toLocaleLowerCase()
    if (terms.some(term => keyText.includes(term))) return []
    const words = (item.words ?? []).filter(word => terms.some(term => word.toLocaleLowerCase().includes(term)))
    if (words.length) return words
    const sectionName = t(TAB_LABELS[section])
    return terms.some(term => sectionName.toLocaleLowerCase().includes(term)) ? [sectionName] : []
  }

  // Rows compare against the default profile, so it loads once per language.
  useEffect(() => {
    let live = true
    void defaultProfile(s.language).then(value => { if (live) setDefaultsProfile(value) })
    return () => { live = false }
  }, [s.language])

  useEffect(() => {
    const root = drawer.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openerRef.current = opener
    root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    return () => {
      if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body || root?.contains(document.activeElement))) {
        opener.focus()
      }
    }
  }, [])

  useLayoutEffect(() => {
    if (!collapsed) return
    const root = drawer.current
    const active = document.activeElement
    if (root && active instanceof HTMLElement && root.contains(active)) {
      const opener = openerRef.current
      if (opener?.isConnected && opener.getAttribute('aria-hidden') !== 'true') opener.focus()
      else active.blur()
    }
  }, [collapsed])

  useLayoutEffect(() => { if (panel.current) panel.current.scrollTop = 0 }, [tab])

  useEffect(() => { if (initialSection) setTab(initialTab(initialSection)) }, [initialSection, sectionRequest])

  useEffect(() => {
    if (collapsed || searching || !initialSection) return
    const anchor = SECTION_ANCHORS[initialSection]
    if (!anchor || tab !== initialTab(initialSection)) return
    let raf = 0
    let tries = 10
    const scrollToAnchor = () => {
      const target = drawer.current?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`)
      if (!target) {
        if (tries-- > 0) raf = requestAnimationFrame(scrollToAnchor)
        return
      }
      const reduceMotion = profile.prefs.reduceMotion === 'on' || (profile.prefs.reduceMotion !== 'off' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      target.scrollIntoView?.({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    }
    raf = requestAnimationFrame(scrollToAnchor)
    return () => cancelAnimationFrame(raf)
  }, [initialSection, sectionRequest, tab, collapsed, searching, profile.prefs.reduceMotion])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Node && drawer.current?.contains(event.target)) return
      if (document.activeElement && document.activeElement !== document.body) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handlers = useRef({ onPatch, onProfileChange, onWallpaperFile, onWallpaperFiles, onWallpaperVideoFile, onWallpaperRemove, onReset, onError, onApplyPreview, onQuickBackup, onCopyBackup, onToggleSafeMode })
  handlers.current = { onPatch, onProfileChange, onWallpaperFile, onWallpaperFiles, onWallpaperVideoFile, onWallpaperRemove, onReset, onError, onApplyPreview, onQuickBackup, onCopyBackup, onToggleSafeMode }

  const ctx: Ctx = {
    t, s, searching, initialAnchor: initialSection, wallpaperUrl, profile, mode: s.theme, store, safe: safeMode,
    patch: changes => handlers.current.onPatch(changes),
    onWallpaperFile: file => handlers.current.onWallpaperFile(file),
    onWallpaperFiles: files => handlers.current.onWallpaperFiles(files),
    onWallpaperVideoFile: file => handlers.current.onWallpaperVideoFile(file),
    onWallpaperRemove: () => handlers.current.onWallpaperRemove(),
    onReset: () => handlers.current.onReset(),
    onError: error => handlers.current.onError(error),
    onApplyPreview: () => handlers.current.onApplyPreview(),
    onQuickBackup: () => handlers.current.onQuickBackup?.(),
    onCopyBackup: () => handlers.current.onCopyBackup?.() ?? Promise.resolve(),
    onToggleSafeMode: () => handlers.current.onToggleSafeMode?.(),
    change: (update, kind) => handlers.current.onProfileChange(update, kind),
    layoutDrafts, onLayoutDraftsChange: setLayoutDrafts, onGridCommit: value => { ownGrid.current = gridSignature(value) }, movedWidgets, onMovedWidgets: setMovedWidgets, widgetCards, onWidgetCardsChange: setWidgetCards, defaults: defaultsProfile, restoreFile,
  }

  const sections = useMemo(() => {
    const visible = searching ? TABS : [tab]
    return visible.map(id => ({ id, items: itemsFor(id, ctx) }))
    // ctx is rebuilt each render: these are all of its values; its callbacks go through `handlers`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, tab, s, profile, t, store, wallpaperUrl, safeMode, initialSection, layoutDrafts, movedWidgets, widgetCards, defaultsProfile, restoreFile])

  const results = searching
    ? sections.map(section => ({
      ...section,
      items: section.items.filter((item: Item) => matches([
        t(TAB_LABELS[section.id]),
        ...(item.card ? [t(item.card)] : []),
        ...item.keys.map(key => t(key)),
        ...(item.words ?? []),
      ].join(' '), query)),
    })).filter(section => section.items.length)
    : sections
  const count = results.reduce((total, section) => total + section.items.length, 0)

  const onDrawerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const root = drawer.current
    if (!root || !(event.target instanceof Node) || !root.contains(event.target)) return
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault()
      if (event.target instanceof HTMLInputElement && event.target.type === 'search' && event.target.value) { setQuery(''); return }
      onClose()
      return
    }
    if (!wide && event.key === 'Tab') {
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(element => (element.offsetParent !== null && !inClosedDisclosure(element)) || element === document.activeElement)
      if (!focusable.length) return
      const first = focusable[0], last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
  }

  const body = (id: TabId, items: Item[]) => {
    const blocks: ReactNode[] = []
    let index = 0
    while (index < items.length) {
      const card = items[index].card
      const chunk: Item[] = []
      while (index < items.length && items[index].card === card) {
        chunk.push(items[index])
        index++
      }
      const renderedChunk = chunk.map(item => {
        const reason = searching ? matchReason(item, id) : []
        return (
          <div className="sd-item" key={item.id}>
            {reason.length > 0 && <p className="sd-matches">{t('settings.findMatches', { terms: reason.join(', ') })}</p>}
            {item.node}
          </div>
        )
      })
      if (card) {
        const anchor = chunk[0].anchor
        blocks.push(
          <section className="wb-card" data-anchor={anchor} key={`card-${card}-${chunk[0].id}`} aria-label={t(card)}>
            <div className="wb-card-head">
              <h3 className="wb-card-title">{t(card)}</h3>
              {card === 'wb.section.templates' && <span className="wb-badge is-accent">{t(TEMPLATE_LABELS[detectTemplate(profile)])}</span>}
            </div>
            {renderedChunk}
          </section>,
        )
      } else {
        blocks.push(...renderedChunk)
      }
    }
    return blocks
  }

  return (
    <>
      {!wide && <div className={`scrim sd-scrim${collapsed ? ' is-collapsed' : ''}`} onClick={onClose} />}
      <aside
        id="workbench-pane"
        ref={drawer}
        className={'drawer sd' + (collapsed ? ' is-collapsed' : '')}
        role={wide ? 'complementary' : 'dialog'}
        aria-modal={wide ? undefined : true}
        aria-label={t('settings.button')}
        aria-hidden={collapsed || undefined}
        tabIndex={-1}
        onKeyDown={onDrawerKeyDown}
      >
        <div
          className="wb-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('wb.resizeHandle')}
          aria-valuemin={WB_MIN_WIDTH}
          aria-valuemax={WB_MAX_WIDTH}
          aria-valuenow={workbenchWidth}
          tabIndex={0}
          onDoubleClick={() => onWorkbenchWidthChange?.(WB_DEFAULT_WIDTH)}
          onPointerDown={event => {
            if (!wide || event.button !== 0 || !onWorkbenchWidthChange) return
            event.preventDefault()
            const startX = event.clientX
            const startWidth = drawer.current?.getBoundingClientRect().width || workbenchWidth
            onWorkbenchResizingChange?.(true)
            const onMove = (move: PointerEvent) => {
              onWorkbenchWidthChange(clampWorkbenchWidth(startWidth + (startX - move.clientX)))
            }
            const onUp = () => {
              onWorkbenchResizingChange?.(false)
              window.removeEventListener('pointermove', onMove)
              window.removeEventListener('pointerup', onUp)
              window.removeEventListener('pointercancel', onUp)
            }
            window.addEventListener('pointermove', onMove)
            window.addEventListener('pointerup', onUp)
            window.addEventListener('pointercancel', onUp)
          }}
          onKeyDown={event => {
            if (!onWorkbenchWidthChange) return
            if (event.key === 'ArrowLeft') { event.preventDefault(); onWorkbenchWidthChange(clampWorkbenchWidth(workbenchWidth + 16)) }
            else if (event.key === 'ArrowRight') { event.preventDefault(); onWorkbenchWidthChange(clampWorkbenchWidth(workbenchWidth - 16)) }
            else if (event.key === 'Home') { event.preventDefault(); onWorkbenchWidthChange(WB_MIN_WIDTH) }
            else if (event.key === 'End') { event.preventDefault(); onWorkbenchWidthChange(WB_MAX_WIDTH) }
          }}
        />
        <header className="wb-header">
          <div className="wb-brand">
            <span className="wb-brand-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" opacity="0.35" />
                <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" opacity="0.35" />
                <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
              </svg>
            </span>
            <h2 className="wb-brand-title">{t('wb.title')}</h2>
          </div>

          <div className="wb-header-actions">
            <button
              type="button"
              className="wb-btn-icon"
              disabled={!onUndo || undoCount === 0}
              onClick={() => onUndo?.()}
              aria-label={undoCount > 0 ? t('wb.undoCount', { count: undoCount }) : t('wb.undo')}
              title={`${t('wb.undo')} (Cmd/Ctrl+Z)`}
            >
              <Undo2 size={14} strokeWidth={2} aria-hidden="true" />
              {undoCount > 0 && <span className="wb-count-badge" aria-hidden="true">{undoCount}</span>}
            </button>

            <button
              type="button"
              className="wb-btn-icon is-accent"
              onClick={() => onQuickBackup?.()}
              aria-label={t('settings.export')}
              title={t('settings.export')}
            >
              <Download size={14} strokeWidth={2} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="wb-btn-icon"
              aria-pressed={safeMode}
              onClick={() => onToggleSafeMode?.()}
              title={t('wb.safeModeTitle')}
            >
              <Shield size={14} strokeWidth={2} aria-hidden="true" />
              <span>{t('wb.safeMode')}</span>
            </button>

            <button
              type="button"
              className="wb-btn-icon"
              onClick={onClose}
              aria-label={t('settings.close')}
              title={`${t('wb.collapse')} (Cmd/Ctrl+\\)`}
            >
              {wide ? <ChevronsRight size={15} strokeWidth={2} aria-hidden="true" /> : <X size={15} strokeWidth={2} aria-hidden="true" />}
            </button>
          </div>
        </header>

        <div className="sd-search">
          <Search size={14} strokeWidth={1.75} aria-hidden="true" />
          <input ref={search} type="search" value={query} placeholder={t('settings.find')} aria-label={t('settings.find')} autoComplete="off" onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" className="sd-icon-button" aria-label={t('settings.findClear')} onClick={() => { setQuery(''); search.current?.focus() }}><X size={14} strokeWidth={1.75} aria-hidden="true" /></button>}
        </div>

        <Tabs.Root value={tab} onValueChange={value => setTab(value as TabId)} orientation="horizontal" className="sd-body">
          {!searching && (
            <Tabs.List className="wb-tabs" aria-label={t('settings.tabs')}>
              {TABS.map(id => (
                <Tabs.Trigger key={id} value={id} className="wb-tab-btn" onClick={() => setTab(id)}>
                  {t(TAB_LABELS[id])}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          )}
          {searching ? (
            <div className="sd-panel" role="region" aria-label={t('settings.findResults')}>
              <SearchTermsContext.Provider value={terms}>
                {searching && <p className="sd-count" role="status">{count ? t('settings.findCount', { count }) : ''}</p>}
                {searching && count === 0 && (
                  <div className="sd-empty">
                    <SearchX size={24} strokeWidth={1.5} aria-hidden="true" />
                    <p>{t('settings.findNone', { query: query.trim() })}</p>
                    <small>{t('settings.findNoneHint')}</small>
                    <button type="button" className="sd-button" onClick={() => { setQuery(''); search.current?.focus() }}>{t('settings.findClear')}</button>
                  </div>
                )}
                {results.map(section => (
                  <section key={section.id} className="sd-section" aria-labelledby={`${uid}-h-${section.id}`}>
                    <h3 id={`${uid}-h-${section.id}`} className="sd-section-title">{t(TAB_LABELS[section.id])}</h3>
                    {body(section.id, section.items)}
                  </section>
                ))}
              </SearchTermsContext.Provider>
            </div>
          ) : (
            <Tabs.Content ref={panel} value={tab} className="sd-panel">
              {results.map(section => (
                <section key={section.id} className="sd-section">
                  {body(section.id, section.items)}
                </section>
              ))}
            </Tabs.Content>
          )}
        </Tabs.Root>
      </aside>
    </>
  )
}
