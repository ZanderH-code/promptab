import { useEffect, useLayoutEffect, useRef } from 'react'

/** `separator` draws a line above the item; `danger` marks a destructive one. */
export type ContextMenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; separator?: boolean }
type Props = { x: number; y: number; items: ContextMenuItem[]; onClose: () => void; returnFocus?: HTMLElement }

/** An item gives focus back before it runs, so a dialog it opens returns focus there, not to the gone menu. */
export function ContextMenu({ x, y, items, onClose, returnFocus }: Props) {
  const menuRef = useRef<HTMLDivElement>(null)
  // Opened near an edge, the menu moves back inside the viewport instead of running off it.
  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const { width, height } = menu.getBoundingClientRect(), margin = 8
    menu.style.left = `${Math.max(margin, Math.min(x, innerWidth - width - margin))}px`
    menu.style.top = `${Math.max(margin, y + height > innerHeight - margin ? innerHeight - height - margin : y)}px`
  }, [x, y, items.length])
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { onClose(); returnFocus?.focus() } }
    window.addEventListener('keydown', close)
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
    return () => window.removeEventListener('keydown', close)
  }, [onClose, returnFocus])

  return (
    <div ref={menuRef} className="context-menu" role="menu" style={{ left: x, top: y }} onClick={event => event.stopPropagation()} onKeyDown={event => {
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'ArrowDown' ? (current + 1) % items.length : event.key === 'ArrowUp' ? (current - 1 + items.length) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1
      if (next >= 0 && items.length) { event.preventDefault(); items[next].focus() }
    }}>
      {items.flatMap(item => [
        ...(item.separator ? [<div key={`${item.label}-separator`} role="separator" />] : []),
        <button key={item.label} type="button" role="menuitem" disabled={item.disabled} data-danger={item.danger || undefined} onClick={() => { returnFocus?.focus({ preventScroll: true }); item.onSelect(); onClose() }}>{item.label}</button>,
      ])}
    </div>
  )
}
