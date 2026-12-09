import { Plus } from 'lucide-react'
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { GridId, SiteId } from '../core/gesture/types'
import type { ProfileV2 } from '../core/schema/profile'
import type { Shortcut } from '../core/model'
import type { Translate } from '../i18n'
import { useReducedMotion } from '../ui/useReducedMotion'
import { clearPending, gestureStore, loadEngine, loadedEngine, settlePending, useGesture, type GridBinding } from './gesture/store'
import { useTileGesture } from './gesture/useTileGesture'
import { GroupMenuTrigger, OpenAllButton, ShortcutLink, headingParts, type ContextMenuEvent } from './ShortcutGridContent'
import { BookmarkFolder } from './lazyWidgets'
import { OnboardingCard, type OnboardingAction } from './OnboardingCard'

export type Group = ProfileV2['bookmarks']['groups'][number]
export type ShortcutGridProps = {
  groups: Group[]; shortcuts: Shortcut[]; t: Translate; language: 'en' | 'zh-CN'
  style: 'tile' | 'list' | 'minimal' | 'card' | 'icon-only' | 'block'; source: string; showGroupTitles: boolean; maxColumns: number; showAdd: boolean; iconColor: 'per-site' | 'accent'; openInNewTab: boolean; liftOnHover: boolean
  reduceMotion?: 'system' | 'on' | 'off'; reduceTransparency?: 'system' | 'on' | 'off'
  onGroups: (update: (groups: Group[]) => Group[]) => void
  onEdit: (shortcut: Shortcut) => void; onAdd: (groupId?: string) => void
  onContextMenu: (event: ContextMenuEvent, shortcut: Shortcut) => void
  onCloseMenu: () => void
  /** `folders` is true in folder display: the first group is the page's grid and the rest are folder tiles. */
  onGroupContextMenu: (event: ContextMenuEvent, group: Group, options?: { folders: boolean }) => void
  onboarding: boolean; onOnboardingAction: (action: OnboardingAction) => void
  /** Folders (default) keep extra groups behind a folder tile; sections show every group under its heading. */
  groupDisplay?: 'folders' | 'sections'; openAll?: boolean; onOpenAll?: (group: Group) => void
}

const LONG_PRESS_LEARNED = 'mnt:long-press-learned'

/** A Chrome long press on touch opens its own menu, which would end the gesture: the machine owns that menu. */
function contextMenu(grid: GridId, event: ContextMenuEvent, item: Shortcut) {
  event.preventDefault()
  event.stopPropagation()
  const gesture = gestureStore.getState().edit.gesture
  if ((gesture.phase === 'pressed' || gesture.phase === 'held') && gesture.input !== 'mouse') return
  const at = { x: event.clientX, y: event.clientY }
  void loadEngine().then(engine => engine.dispatch({ type: 'contextMenu', grid, item: item.id as SiteId, at }), () => {})
}

/** Every press, drag and keyboard placement goes through the gesture store; this component only draws what the store says. */
export function ShortcutGrid({ groups, shortcuts, onboarding, onOnboardingAction, t, language, onGroups, onEdit, onAdd, onContextMenu, onCloseMenu, onGroupContextMenu, style, source, showGroupTitles, maxColumns, showAdd, iconColor, openInNewTab, liftOnHover, reduceMotion = 'system', reduceTransparency = 'system', groupDisplay, openAll, onOpenAll }: ShortcutGridProps) {
  const root = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion(reduceMotion)
  const names = new Map(shortcuts.map(item => [item.id, item]))
  const groupName = (group: Group) => group.builtinName === 'quick-links' ? t('builtin.quickLinks') : group.name
  const find = (id: string) => names.get(id) ?? groups.flatMap(group => group.items).find(item => item.id === id)
  // Until a website's menu has opened once, touch screens say under the grid that a long press opens it.
  const [touchHint, setTouchHint] = useState(() => !localStorage.getItem(LONG_PRESS_LEARNED))
  const websiteMenu: ShortcutGridProps['onContextMenu'] = (event, shortcut) => {
    if (touchHint) { localStorage.setItem(LONG_PRESS_LEARNED, '1'); setTouchHint(false) }
    onContextMenu(event, shortcut)
  }
  const binding = useRef<GridBinding>(null!)
  binding.current = {
    root, groups, source, language, onGroups, onContextMenu: websiteMenu, onCloseMenu, onEdit, newFolder: t('groups.newFolder'),
    shortcut: id => { const item = find(id); return item && (item.builtinName === 'sample-website' ? { ...item, name: t('builtin.sampleWebsite') } : item) },
    groupName: id => { const group = groups.find(candidate => candidate.id === id); return group ? groupName(group) : id },
  }
  const { grid, bind, warm } = useTileGesture(binding, true)
  const view = useGesture(state => state.view?.grid === grid ? state.view : null)
  const selection = useGesture(state => state.edit.selection)
  // Only the engine selects, so a selection means it has loaded.
  const engine = loadedEngine()
  // A committed edit shows at once, over whatever the saved groups become, until they hold it. An edit
  // whose save never lands stops being shown after a while.
  const pending = useGesture(state => state.pending)
  useEffect(() => { settlePending(); loadedEngine()?.sync() }, [groups])
  useEffect(() => { if (!pending.length) return; const timer = setTimeout(clearPending, 3000); return () => clearTimeout(timer) }, [pending])
  const shown = pending.length && engine ? engine.shown(groups, pending) : groups
  const visibleGroups = source === 'all' ? shown : shown.filter(group => group.id === source)
  const folderMode = source === 'all' && visibleGroups.length >= 2 && groupDisplay !== 'sections'
  const hasItems = visibleGroups.some(group => group.items.length > 0)
  const groupMenu = (event: ContextMenuEvent, group: Group) => onGroupContextMenu(event, group, { folders: folderMode })

  // Slide tiles to where a reflow put them; the engine also re-measures the targets for the gesture.
  const placed = useRef(new Map<string, { x: number; y: number }>())
  useLayoutEffect(() => {
    if (engine && (view || pending.length || placed.current.size)) placed.current = engine.flip(grid, placed.current, reducedMotion, !!(view || pending.length))
  })

  const tile = (item: Shortcut, className: string) => {
    const carried = view?.carry.includes(item.id as SiteId)
    const mode = carried ? view!.mode : undefined
    const selected = selection.has(item.id as SiteId)
    return <div key={item.id} className={className} data-sortable-id={item.id} style={mode === 'drag' ? { display: 'none' } : undefined}
      data-dragging={mode && { held: 'held', drag: 'hidden', placing: 'true' }[mode]} data-selected={selected || undefined}
      data-merge-target={view?.merge === item.id || undefined} {...bind(item.id)}>
      {selected && <span className="mnt-select-mark" aria-hidden="true" />}
      <ShortcutLink item={item} iconColor={iconColor} openInNewTab={openInNewTab} liftOnHover={liftOnHover} t={t} onContextMenu={(event, item) => contextMenu(grid, event, item)} gesture selected={selected && engine ? engine.selectionStrings[language].selected : undefined} />
    </div>
  }
  const copy = (id: string) => { const item = find(id); return item && <ShortcutLink item={item} iconColor={iconColor} openInNewTab={false} liftOnHover={false} t={t} onContextMenu={() => {}} /> }
  /** A group's tiles, with the drop placeholder in the slot a drag would take; the carried tile stays mounted, hidden. */
  const tiles = (group: Group, items: Shortcut[], className: string) => {
    const drag = view?.mode === 'drag' ? view : null
    const here = drag && (drag.slot ? drag.slot.group === group.id : items.some(item => item.id === drag.carry[0]))
    const placeholder = <div key="placeholder" className={`${className} mnt-drop-placeholder`} aria-hidden="true">{drag && copy(drag.carry[0])}</div>
    const out = items.flatMap(item => here && (drag.slot ? drag.slot.before === item.id : item.id === drag.carry[0]) ? [placeholder, tile(item, className)] : [tile(item, className)])
    if (here && drag.slot?.before === null) out.push(placeholder)
    return out
  }

  return <div ref={root} className={`bookmarks mnt-group mnt-bookmark-${style}`} style={{ '--mnt-columns': maxColumns, '--mnt-grid-max-width': `${maxColumns * 192 - 12}px` } as CSSProperties} data-display-drag="" data-reduce-motion={reducedMotion || undefined} onPointerOver={warm} onTouchStart={warm} onFocus={warm}>
    {engine && selection.size > 0 && visibleGroups.some(group => group.items.some(item => selection.has(item.id as SiteId))) && <engine.SelectionBar grid={grid} language={language} count={selection.size} />}
    {onboarding && !hasItems && <OnboardingCard t={t} onAction={onOnboardingAction} />}
    {(folderMode ? visibleGroups.slice(0, 1) : visibleGroups).map(group => { const parts = headingParts(group, openAll, !!onOpenAll); const hasHeading = showGroupTitles && parts.any && !(onboarding && group.items.length === 0); return <div key={group.id} className="mnt-group-section" data-drop-group={group.id}>
      {hasHeading && <GroupMenuTrigger group={group} className="shortcuts-heading mnt-group-title" ariaLabel={t('groups.menuLabel', { name: groupName(group) })} onGroupContextMenu={groupMenu}>
        {!folderMode && (group.collapsed || groups.length > 1) ? <button type="button" className="mnt-group-toggle" aria-expanded={!group.collapsed} aria-label={t(group.collapsed ? 'groups.expand' : 'groups.collapse', { name: groupName(group) })} onClick={() => onGroups(current => current.map(g => g.id === group.id ? { ...g, collapsed: !g.collapsed } : g))}>{group.collapsed ? '▸' : '▾'}</button> : null}
        {parts.name && <span className="mnt-group-name">{groupName(group)}</span>}{parts.open && onOpenAll && <OpenAllButton group={group} label={t('groups.openAllNamed', { name: groupName(group) })} text={t('groups.openAll')} onOpenAll={onOpenAll} />}<span className="line" /><span className="count">{String(group.items.length).padStart(2, '0')}</span>
        {/* The heading itself is the keyboard's way in (Shift+F10), so this pointer button is not a tab stop. */}
        <button type="button" className="mnt-group-more" tabIndex={-1} aria-haspopup="menu" aria-label={t('groups.menuLabel', { name: groupName(group) })} onClick={event => {
          event.stopPropagation()
          const rect = event.currentTarget.getBoundingClientRect()
          groupMenu({ clientX: rect.right, clientY: rect.bottom, focusTarget: event.currentTarget.parentElement ?? undefined, preventDefault() {}, stopPropagation() {} }, group)
        }}>⋯</button>
      </GroupMenuTrigger>}
      {(folderMode || !hasHeading || !group.collapsed) && <div className="grid" data-group={group.id} style={{ '--mnt-item-count': group.items.length + (folderMode ? visibleGroups.length - 1 : 0) + (showAdd && group === visibleGroups[0] ? 1 : 0), '--mnt-columns': maxColumns, '--mnt-grid-max-width': `${maxColumns * 192 - 12}px` } as CSSProperties}>
        {tiles(group, group.items.map(stored => names.get(stored.id) ?? stored), 'shortcut-wrap')}
        {folderMode && <Suspense fallback={null}>{visibleGroups.slice(1).map(folder => <BookmarkFolder key={folder.id} grid={grid} group={folder} name={groupName(folder)} shortcuts={shortcuts} style={style} iconColor={iconColor} reduceMotion={reduceMotion} reduceTransparency={reduceTransparency} t={t} onContextMenu={groupMenu} renderItems={items => tiles(folder, items, 'mnt-folder-dialog-item')} />)}</Suspense>}
        {showAdd && group === visibleGroups[0] && !(onboarding && group.items.length === 0) && <button className="add-shortcut" onClick={() => onAdd(group.id)}><span><Plus size={24} strokeWidth={1.5} aria-hidden="true" /></span>{t('shortcuts.add')}</button>}
      </div>}
    </div> })}
    {!groups.length && !onboarding && showAdd && <button className="add-shortcut" onClick={() => onAdd()}><span><Plus size={24} aria-hidden="true" /></span>{t('shortcuts.add')}</button>}
    {touchHint && hasItems && <p className="mnt-touch-hint">{t('groups.longPressHint')}</p>}
    {/* With starter websites the card goes below them, so the websites stay above the fold. */}
    {onboarding && hasItems && <OnboardingCard t={t} onAction={onOnboardingAction} hasWebsites />}
    {/* A view only exists once the engine has loaded, so its layer renders in the same frame. */}
    {view && engine && <engine.DragLayer grid={grid} reducedMotion={reducedMotion} render={copy} />}
  </div>
}
