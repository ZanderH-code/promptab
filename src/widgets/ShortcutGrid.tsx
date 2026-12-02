import { ArrowRight, GripVertical, Pencil, Plus, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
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
  groups: Group[]; shortcuts: Shortcut[]; editing: boolean; t: Translate; language: 'en' | 'zh-CN'
  style: 'tile' | 'list' | 'minimal' | 'card' | 'icon-only' | 'block'; source: string; showGroupTitles: boolean; maxColumns: number; showAdd: boolean; iconColor: 'per-site' | 'accent'; openInNewTab: boolean; liftOnHover: boolean
  reduceMotion?: 'system' | 'on' | 'off'; reduceTransparency?: 'system' | 'on' | 'off'
  onGroups: (update: (groups: Group[]) => Group[]) => void
  onEdit: (shortcut: Shortcut) => void; onRemove: (shortcut: Shortcut) => void; onMove: (shortcut: Shortcut) => void; onAdd: (groupId?: string) => void
  onContextMenu: (event: ContextMenuEvent, shortcut: Shortcut) => void
  onCloseMenu: () => void
  /** `folders` is true in folder display: the first group is the page's grid and the rest are folder tiles. */
  onGroupContextMenu: (event: ContextMenuEvent, group: Group, options?: { folders: boolean }) => void
  onboarding: boolean; onOnboardingAction: (action: OnboardingAction) => void
  /** Folders (default) keep extra groups behind a folder tile; sections show every group under its heading. */
  groupDisplay?: 'folders' | 'sections'; openAll?: boolean; onOpenAll?: (group: Group) => void
}
const EditingShortcutGrid = lazy(() => import('./EditingShortcutGrid').then(module => ({ default: module.EditingShortcutGrid })))

export function ShortcutGrid(props: ShortcutGridProps) {
  const display = <DisplayGrid {...props} />
  return props.editing ? <Suspense fallback={display}><EditingShortcutGrid {...props} /></Suspense> : display
}

/** A Chrome long press on touch opens its own menu, which would end the gesture: the machine owns that menu. */
function contextMenu(grid: GridId, event: ContextMenuEvent, item: Shortcut) {
  event.preventDefault()
  event.stopPropagation()
  const gesture = gestureStore.getState().edit.gesture
  if ((gesture.phase === 'pressed' || gesture.phase === 'held') && gesture.input !== 'mouse') return
  const at = { x: event.clientX, y: event.clientY }
  void loadEngine().then(engine => engine.dispatch({ type: 'contextMenu', grid, item: item.id as SiteId, at }), () => {})
}

/**
 * The website grid outside edit mode, and its placeholder while edit mode loads. Every press, drag and
 * keyboard placement goes through the gesture store; this component only draws what the store says.
 */
function DisplayGrid({ groups, shortcuts, editing, onboarding, onOnboardingAction, t, language, onGroups, onEdit, onMove, onRemove, onAdd, onContextMenu, onCloseMenu, onGroupContextMenu, style, source, showGroupTitles, maxColumns, showAdd, iconColor, openInNewTab, liftOnHover, reduceMotion = 'system', reduceTransparency = 'system', groupDisplay, openAll, onOpenAll }: ShortcutGridProps) {
  const root = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion(reduceMotion)
  const names = new Map(shortcuts.map(item => [item.id, item]))
  const groupName = (group: Group) => group.builtinName === 'quick-links' ? t('builtin.quickLinks') : group.name
  const find = (id: string) => names.get(id) ?? groups.flatMap(group => group.items).find(item => item.id === id)
  const binding = useRef<GridBinding>(null!)
  binding.current = {
    root, groups, source, language, onGroups, onContextMenu, onCloseMenu, onEdit, newFolder: t('groups.newFolder'),
    shortcut: id => { const item = find(id); return item && (item.builtinName === 'sample-website' ? { ...item, name: t('builtin.sampleWebsite') } : item) },
    groupName: id => { const group = groups.find(candidate => candidate.id === id); return group ? groupName(group) : id },
  }
  const { grid, bind, warm } = useTileGesture(binding, !editing)
  const view = useGesture(state => state.view?.grid === grid ? state.view : null)
  const selection = useGesture(state => state.edit.selection)
  // Only the engine selects, so a selection means it has loaded.
  const engine = loadedEngine()
  // A committed edit shows at once, over whatever the saved groups become, until they hold it. An edit
  // whose save never lands stops being shown after a while.
  const pending = useGesture(state => state.pending)
  useEffect(() => { settlePending(); loadedEngine()?.sync() }, [groups])
  useEffect(() => { if (!pending.length) return; const timer = setTimeout(clearPending, 3000); return () => clearTimeout(timer) }, [pending])
  const shown = pending.length && engine && !editing ? engine.shown(groups, pending) : groups
  const visibleGroups = source === 'all' ? shown : shown.filter(group => group.id === source)
  const folderMode = !editing && source === 'all' && visibleGroups.length >= 2 && groupDisplay !== 'sections'
  const hasItems = visibleGroups.some(group => group.items.length > 0)
  const groupMenu = (event: ContextMenuEvent, group: Group) => onGroupContextMenu(event, group, { folders: folderMode })

  // Slide tiles to where a reflow put them; the engine also re-measures the targets for the gesture.
  const placed = useRef(new Map<string, { x: number; y: number }>())
  useLayoutEffect(() => {
    if (engine && (view || pending.length || placed.current.size)) placed.current = engine.flip(grid, placed.current, reducedMotion, !!(view || pending.length))
  })

  const tile = (item: Shortcut, className: string) => {
    const carried = view?.carry.includes(item.id as SiteId)
    const name = item.builtinName === 'sample-website' ? t('builtin.sampleWebsite') : item.name
    const mode = carried ? view!.mode : undefined
    const selected = selection.has(item.id as SiteId)
    return <div key={item.id} className={className} data-sortable-id={item.id} style={mode === 'drag' ? { display: 'none' } : undefined}
      data-dragging={mode && { held: 'held', drag: 'hidden', placing: 'true' }[mode]} data-selected={selected || undefined}
      data-merge-target={view?.merge === item.id || undefined} {...bind(item.id)}>
      {selected && <span className="mnt-select-mark" aria-hidden="true" />}
      {editing && <input type="checkbox" aria-label={t('groups.select', { name })} checked={false} disabled />}
      <ShortcutLink item={item} iconColor={iconColor} openInNewTab={openInNewTab} liftOnHover={liftOnHover} t={t} onContextMenu={editing ? onContextMenu : (event, item) => contextMenu(grid, event, item)} gesture={!editing} selected={selected && engine ? engine.selectionStrings[language].selected : undefined} />
      {editing && <div className="shortcut-actions"><button aria-label={t('shortcuts.editNamed', { name })} onClick={() => onEdit(item)}><span className="visually-hidden">{t('common.edit')}</span><Pencil size={16} aria-hidden="true" /></button><button aria-label={t('shortcuts.moveToGroupNamed', { name })} onClick={() => onMove(item)}><span className="visually-hidden">{t('shortcuts.moveToGroup')}</span><ArrowRight size={16} aria-hidden="true" /></button><button aria-label={t('shortcuts.deleteNamed', { name })} onClick={() => onRemove(item)}><span className="visually-hidden">{t('shortcuts.delete')}</span><X size={16} aria-hidden="true" /></button></div>}
      {editing && <button className="drag-handle" disabled aria-label={t('shortcuts.drag')}><GripVertical size={20} strokeWidth={1.5} aria-hidden="true" /></button>}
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

  return <div ref={root} className={`bookmarks mnt-group mnt-bookmark-${style}`} style={{ '--mnt-columns': maxColumns, '--mnt-grid-max-width': `${maxColumns * 192 - 12}px` } as CSSProperties} aria-busy={editing || undefined} data-display-drag={editing ? undefined : ''} data-reduce-motion={reducedMotion || undefined} onPointerOver={warm} onTouchStart={warm} onFocus={warm}>
    {engine && selection.size > 0 && visibleGroups.some(group => group.items.some(item => selection.has(item.id as SiteId))) && <engine.SelectionBar grid={grid} language={language} count={selection.size} />}
    {onboarding && !hasItems && <OnboardingCard t={t} onAction={onOnboardingAction} />}
    {(folderMode ? visibleGroups.slice(0, 1) : visibleGroups).map(group => { const parts = headingParts(group, openAll, !!onOpenAll); return <div key={group.id} className="mnt-group-section" data-drop-group={group.id}>
      {(showGroupTitles || editing) && (parts.any || editing) && !(onboarding && group.items.length === 0) && <GroupMenuTrigger group={group} className={`shortcuts-heading mnt-group-title ${showGroupTitles ? '' : 'mnt-group-title-hidden'}`} ariaLabel={t('groups.menuLabel', { name: groupName(group) })} onGroupContextMenu={groupMenu}>
        {!folderMode && (editing || group.collapsed || groups.length > 1) ? <button type="button" className={editing ? undefined : 'mnt-group-toggle'} aria-expanded={!group.collapsed} aria-label={t(group.collapsed ? 'groups.expand' : 'groups.collapse', { name: groupName(group) })} onClick={() => onGroups(current => current.map(g => g.id === group.id ? { ...g, collapsed: !g.collapsed } : g))}>{group.collapsed ? '▸' : '▾'}</button> : null}
        {(parts.name || editing) && <span className="mnt-group-name">{groupName(group)}</span>}{!editing && parts.open && onOpenAll && <OpenAllButton group={group} label={t('groups.openAllNamed', { name: groupName(group) })} text={t('groups.openAll')} onOpenAll={onOpenAll} />}<span className="line" /><span className="count">{String(group.items.length).padStart(2, '0')}</span>        {editing && <div className="group-actions"><button type="button" aria-label={t('groups.rename')} disabled><Pencil size={15} aria-hidden="true" /></button><button type="button" aria-label={t('groups.delete')} disabled><X size={15} aria-hidden="true" /></button></div>}
      </GroupMenuTrigger>}
      {(folderMode || !group.collapsed) && <div className="grid" data-group={group.id} style={{ '--mnt-item-count': group.items.length + (folderMode ? visibleGroups.length - 1 : 0) + (showAdd && group === visibleGroups[0] ? 1 : 0), '--mnt-columns': maxColumns, '--mnt-grid-max-width': `${maxColumns * 192 - 12}px` } as CSSProperties}>
        {tiles(group, group.items.map(stored => names.get(stored.id) ?? stored), 'shortcut-wrap')}
        {folderMode && <Suspense fallback={null}>{visibleGroups.slice(1).map(folder => <BookmarkFolder key={folder.id} grid={grid} group={folder} name={groupName(folder)} shortcuts={shortcuts} style={style} iconColor={iconColor} reduceMotion={reduceMotion} reduceTransparency={reduceTransparency} t={t} onContextMenu={groupMenu} renderItems={items => tiles(folder, items, 'mnt-folder-dialog-item')} />)}</Suspense>}
        {(editing || (showAdd && group === visibleGroups[0])) && !(onboarding && group.items.length === 0) && <button className="add-shortcut" onClick={() => onAdd(group.id)}><span><Plus size={24} strokeWidth={1.5} aria-hidden="true" /></span>{t('shortcuts.add')}</button>}
      </div>}
    </div> })}
    {!groups.length && !onboarding && (editing || showAdd) && <button className="add-shortcut" onClick={() => onAdd()}><span><Plus size={24} aria-hidden="true" /></span>{t('shortcuts.add')}</button>}
    {/* With starter websites the card goes below them, so the websites stay above the fold. */}
    {onboarding && hasItems && <OnboardingCard t={t} onAction={onOnboardingAction} hasWebsites />}
    {/* A view only exists once the engine has loaded, so its layer renders in the same frame. */}
    {view && engine && <engine.DragLayer grid={grid} reducedMotion={reducedMotion} render={copy} />}
  </div>
}
