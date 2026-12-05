import { X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Shortcut } from '../core/model'
import type { Translate } from '../i18n'
import type { GridId, GroupId } from '../core/gesture/types'
import { GroupMenuTrigger, type ContextMenuEvent } from './ShortcutGridContent'
import type { Group } from './ShortcutGrid'
import { loadedEngine, openFolder, useGesture } from './gesture/store'
import { WebsiteIcon } from './WebsiteIcon'
import { useReducedMotion, useReducedTransparency } from '../ui/useReducedMotion'
import '../i18n/lazy'

type Props = {
  /** The website grid this folder belongs to; its gesture store opens the dialog and draws the drag. */
  grid: GridId
  group: Group
  name: string
  shortcuts: Shortcut[]
  style: 'tile' | 'list' | 'minimal' | 'card' | 'icon-only' | 'block'
  iconColor: 'per-site' | 'accent'
  reduceMotion: 'system' | 'on' | 'off'
  reduceTransparency: 'system' | 'on' | 'off'
  t: Translate
  onContextMenu: (event: ContextMenuEvent, group: Group) => void
  /** The dialog's websites, drawn by the grid so they take part in its gestures. */
  renderItems: (items: Shortcut[]) => ReactNode
}

export function BookmarkFolder({ grid, group, name, shortcuts, style, iconColor, reduceMotion, reduceTransparency, t, onContextMenu, renderItems }: Props) {
  const open = useGesture(state => state.folder?.grid === grid && state.folder.group === group.id)
  // A drag that left the dialog closed it; the dialog stays mounted, hidden, until the finger lifts.
  const parked = useGesture(state => state.parked?.grid === grid && state.parked.group === group.id && !open)
  const dropTarget = useGesture(state => state.view?.grid === grid && state.view.into === group.id)
  const setOpen = (value: boolean) => openFolder(grid, value ? group.id as GroupId : null)
  useLayoutEffect(() => { if (parked) loadedEngine()?.measure(grid) }, [parked, grid])
  const titleId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLElement>(null)
  const items = useMemo(() => {
    const latest = new Map(shortcuts.map(shortcut => [shortcut.id, shortcut]))
    return group.items.map(stored => latest.get(stored.id) ?? stored).map(item => item.builtinName === 'sample-website'
      ? { ...item, name: t('builtin.sampleWebsite'), icon: t('builtin.sampleWebsiteIcon') }
      : item)
  }, [group.items, shortcuts, t])
  const reducedTransparency = useReducedTransparency(reduceTransparency)
  const reducedMotion = useReducedMotion(reduceMotion)
  const portalRoot = document.querySelector('.mnt-root') ?? document.body

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : trigger.current
    const previousOverflow = document.body.style.overflow
    const previousRootOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const firstLink = dialog.current?.querySelector<HTMLElement>('.mnt-folder-dialog-grid a[href]')
    ;(firstLink ?? closeButton.current)?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
      document.documentElement.style.overflow = previousRootOverflow
      if (trigger.current?.isConnected) trigger.current.focus()
      else if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [open])

  useEffect(() => {
    if (open && dialog.current && !dialog.current.contains(document.activeElement) && !document.querySelector('.context-menu') && !document.querySelector('.modal-backdrop')) {
      ;(dialog.current.querySelector<HTMLElement>('.mnt-folder-dialog-grid a[href]') ?? closeButton.current)?.focus()
    }
  }, [items, open])

  useEffect(() => {
    if (!open) return
    const keepMenuTabInsideDialog = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !(event.target instanceof Element) || !event.target.closest('.context-menu')) return
      const dialogItems = Array.from(dialog.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      const menuItems = Array.from(document.querySelectorAll<HTMLElement>('.context-menu [role="menuitem"]'))
      if (!dialogItems.length || !menuItems.length) return
      if (event.shiftKey && event.target === menuItems[0]) {
        event.preventDefault()
        dialogItems.at(-1)?.focus()
      } else if (!event.shiftKey && event.target === menuItems.at(-1)) {
        event.preventDefault()
        dialogItems[0].focus()
      }
    }
    const keepFocusInsideModal = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement) || dialog.current?.contains(event.target) || event.target.closest('.context-menu, .modal-backdrop')) return
      ;(dialog.current?.querySelector<HTMLElement>('.mnt-folder-dialog-grid a[href]') ?? closeButton.current)?.focus()
    }
    document.addEventListener('keydown', keepMenuTabInsideDialog, true)
    document.addEventListener('focusin', keepFocusInsideModal, true)
    return () => {
      document.removeEventListener('keydown', keepMenuTabInsideDialog, true)
      document.removeEventListener('focusin', keepFocusInsideModal, true)
    }
  }, [open])

  const modal = (open || parked) && createPortal(
    <div className="mnt-folder-backdrop" data-reduce-motion={reducedMotion || undefined} data-folder-backdrop data-parked={parked || undefined} onClick={event => {
      if (event.target === event.currentTarget) setOpen(false)
    }}>
      <section
        ref={dialog}
        className="mnt-folder-dialog"
        data-folder={group.id}
        data-grid={grid}
        data-parked={parked || undefined}
        data-reduce-transparency={reducedTransparency || undefined}
        data-reduce-motion={reducedMotion || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            if (document.querySelector('.context-menu')) return
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
            return
          }
          if (event.key === 'Tab') {
            const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
            if (focusable.length === 0) {
              event.preventDefault()
              dialog.current?.focus()
            } else if (event.shiftKey && document.activeElement === focusable[0]) {
              event.preventDefault()
              focusable.at(-1)?.focus()
            } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
              event.preventDefault()
              focusable[0].focus()
            }
          }
          // Keep app-level shortcuts and undo from affecting the page behind this modal.
          event.stopPropagation()
        }}
      >
        <header className="mnt-folder-dialog-header">
          <h2 id={titleId}>{name}</h2>
          <button ref={closeButton} type="button" className="mnt-folder-close" aria-label={t('groups.folderClose')} onClick={() => setOpen(false)}><X aria-hidden="true" /></button>
        </header>
        {items.length ? <div className="mnt-folder-dialog-grid" data-group={group.id} style={{ '--mnt-folder-icon-size': 'calc(var(--mnt-icon-size, 64px) * 1.25)' } as CSSProperties}>
          {renderItems(items)}
        </div> : <div className="mnt-folder-empty"><p>{t('groups.folderEmpty')}</p><p>{t('groups.folderEmptyHint')}</p></div>}
      </section>
    </div>, portalRoot)

  return <>
    <GroupMenuTrigger group={group} className="mnt-folder-menu-trigger" ariaLabel={t('groups.menuLabel', { name })} onGroupContextMenu={onContextMenu} focusable={false} allowButtonLongPress suppressClickAfterLongPress>
      <button ref={trigger} type="button" className={`mnt-folder mnt-folder-style-${style}`} data-folder={group.id} data-drop-target={dropTarget ? 'true' : undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={t('groups.folderOpen', { name, count: items.length })} title={name} onClick={() => setOpen(true)}>
        <span className="mnt-folder-preview" aria-hidden="true">
          {items.slice(0, 4).map(item => <span className="mnt-folder-preview-item" key={item.id} style={{ '--tile': item.color } as CSSProperties}><WebsiteIcon mono={iconColor === 'accent'} shortcut={iconColor === 'accent' ? { ...item, iconColorMode: 'accent' } : item} /></span>)}
          {items.length === 0 && <span className="mnt-folder-preview-empty" />}
        </span>
        <span className="mnt-folder-name">{name}</span>
      </button>
    </GroupMenuTrigger>
    {modal}
  </>
}
