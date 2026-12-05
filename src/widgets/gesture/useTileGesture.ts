import { useEffect, useId, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { GridId, PointerInput, SiteId } from '../../core/gesture/types'
import { ensureAnnouncer, gestureStore, loadEngine, registerGrid, type GridBinding } from './store'

/** A pointer that lifts before the engine has loaded was a tap: the press is dropped, not started late. */
function untilReleased() {
  const state = { released: false }
  const types = ['pointerup', 'pointercancel', 'touchend', 'touchcancel']
  const done = () => { state.released = true; for (const type of types) window.removeEventListener(type, done, true) }
  for (const type of types) window.addEventListener(type, done, true)
  return { state, stop: () => { for (const type of types) window.removeEventListener(type, done, true) } }
}

/**
 * Registers a website grid with the gesture store. Returns its id, the handlers each tile wrapper
 * spreads, and `warm`, which loads the engine on first contact so a press rarely waits for it.
 */
export function useTileGesture(binding: { current: GridBinding }, enabled: boolean) {
  const grid = useId() as GridId
  const language = binding.current.language
  useEffect(() => enabled ? registerGrid(grid, binding) : undefined, [grid, binding, enabled])
  useEffect(() => { if (enabled) ensureAnnouncer(language) }, [enabled, language])
  const bind = (item: string) => enabled ? {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary) return
      const rect = event.currentTarget.getBoundingClientRect(), point = { x: event.clientX, y: event.clientY }
      const input = (event.pointerType || 'mouse') as PointerInput, pointerId = event.pointerId, at = performance.now(), touched = event.target
      const watch = untilReleased()
      void loadEngine().then(engine => {
        if (!watch.state.released) engine.press(grid, item as SiteId, input, pointerId, point, rect, at, touched)
      }, () => {}).finally(watch.stop)
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      // Space picks the website up; Enter stays the link's own.
      if (event.key !== ' ' || event.defaultPrevented || !(event.target instanceof HTMLAnchorElement)) return
      event.preventDefault()
      const link = event.target, rect = event.currentTarget.getBoundingClientRect()
      // Focus that moved on while the engine loaded took the keyboard with it.
      void loadEngine().then(engine => { if (document.activeElement === link) engine.pickUp(grid, item as SiteId, rect) }, () => {})
    },
    // Shift, Ctrl or ⌘ selects or deselects instead of opening; while any website is selected, so does a plain pointer click or tap (Enter keeps opening the link).
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.detail === 0 || (!event.shiftKey && !event.ctrlKey && !event.metaKey && !gestureStore.getState().edit.selection.size)) return
      event.preventDefault()
      void loadEngine().then(engine => engine.dispatch({ type: 'toggleSelect', item: item as SiteId }), () => {})
    },
  } : {}
  const warm = enabled ? () => { void loadEngine() } : undefined
  return { grid, bind, warm }
}
