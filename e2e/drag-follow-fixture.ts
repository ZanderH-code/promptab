import { expect, type Page } from '@playwright/test'

export type FollowFrame = { t: number; delta: number | null; visible: boolean; error: number | null; cursor: { x: number; y: number } | null; center: { x: number; y: number } | null; size: { w: number; h: number } | null; grab: { x: number; y: number } | null }

/**
 * Installs a rAF sampler. Every frame records the cursor, the pointer delta since press, whether a
 * dragged visual exists, and the distance between that visual's centre and
 * (cursor − grab offset + half the visual's own size). Sampling runs after the frame callbacks, so
 * the committed position is what gets measured.
 */
export async function installFollowSampler(page: Page) {
  await page.evaluate(() => {
    type Down = { id: string | null; x: number; y: number; left: number; top: number }
    type State = { frames: FollowFrame[]; cursor: { x: number; y: number } | null; down: Down | null; running: boolean }
    type FollowFrame = { t: number; delta: number | null; visible: boolean; error: number | null; cursor: { x: number; y: number } | null; center: { x: number; y: number } | null; size: { w: number; h: number } | null; grab: { x: number; y: number } | null }
    const state: State = { frames: [], cursor: null, down: null, running: false }
    ;(window as unknown as { __follow: State }).__follow = state
    const setCursor = (x: number, y: number) => { state.cursor = { x, y } }
    const press = (target: Element | null, x: number, y: number) => {
      const node = target?.closest?.('[data-sortable-id]') as HTMLElement | null
      if (!node) { state.down = null; return }
      const rect = node.getBoundingClientRect()
      state.down = { id: node.getAttribute('data-sortable-id'), x, y, left: rect.left, top: rect.top }
    }
    window.addEventListener('pointermove', event => setCursor(event.clientX, event.clientY), true)
    window.addEventListener('pointerdown', event => press(event.target as Element | null, event.clientX, event.clientY), true)
    window.addEventListener('touchmove', event => { const touch = event.touches[0]; if (touch) setCursor(touch.clientX, touch.clientY) }, true)
    window.addEventListener('touchstart', event => {
      const touch = event.touches[0]
      if (touch) { setCursor(touch.clientX, touch.clientY); press(event.target as Element | null, touch.clientX, touch.clientY) }
    }, true)
    const errorAgainst = (frame: FollowFrame, cursor: { x: number; y: number }) =>
      Math.hypot(frame.center!.x - (cursor.x - frame.grab!.x + frame.size!.w / 2), frame.center!.y - (cursor.y - frame.grab!.y + frame.size!.h / 2))
    const sample = () => {
      const overlay = document.querySelector('.mnt-drag-overlay')
      const moving = overlay?.parentElement ?? document.querySelector('[data-sortable-id][data-dragging="true"]')
      const cursor = state.cursor ? { x: state.cursor.x, y: state.cursor.y } : null
      const rect = moving?.getBoundingClientRect()
      const grab = state.down ? { x: state.down.x - state.down.left, y: state.down.y - state.down.top } : null
      const frame: FollowFrame = {
        t: performance.now(), delta: null, visible: !!moving, error: null, cursor,
        center: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null,
        size: rect ? { w: rect.width, h: rect.height } : null,
        grab,
      }
      if (cursor && state.down) frame.delta = Math.hypot(cursor.x - state.down.x, cursor.y - state.down.y)
      if (rect && cursor && grab) frame.error = errorAgainst(frame, cursor)
      state.frames.push(frame)
    }
    const tick = () => { if (!state.running) return; requestAnimationFrame(tick); setTimeout(sample, 0) }
    ;(window as unknown as { __followStart: () => void }).__followStart = () => {
      state.frames = []; state.cursor = null; state.down = null; state.running = true; requestAnimationFrame(tick)
    }
    ;(window as unknown as { __followStop: () => FollowFrame[] }).__followStop = () => { state.running = false; return state.frames }
  })
}

export const startFollow = (page: Page) => page.evaluate(() =>
  (window as unknown as { __followStart: () => void }).__followStart())
export const stopFollow = (page: Page): Promise<FollowFrame[]> => page.evaluate(() =>
  (window as unknown as { __followStop: () => FollowFrame[] }).__followStop())

/**
 * Waits in-page for the floating copy, i.e. for the 450 ms long press to lift the tile. A locator
 * visibility poll can resolve hundreds of milliseconds late under load; an rAF poll resolves on the
 * frame the copy mounts.
 */
export const waitForDragStart = (page: Page) => page.waitForFunction(() => !!document.querySelector('.mnt-drag-overlay'), undefined, { polling: 'raf', timeout: 3000 })

/**
 * Waits until the grid has processed the last move with the intended item as the target: the carried
 * tile is out of the flow and the drop placeholder sits right beside `overId`, in the slot it gave up.
 * Touch release before this point can drop on a stale slot, so this is a real signal rather than a
 * longer sleep.
 */
export async function waitForOver(page: Page, activeId: string, overId: string, timeout = 4000) {
  await expect.poll(() => page.evaluate(({ activeId, overId }) => {
    const active = document.querySelector(`.bookmarks [data-sortable-id="${CSS.escape(activeId)}"][data-dragging]`)
    const placeholder = document.querySelector('.bookmarks .mnt-drop-placeholder')
    if (!active || !placeholder?.parentElement) return false
    const shown = Array.from(placeholder.parentElement.children).filter(node => !node.matches('[data-dragging="hidden"]'))
    const over = shown.findIndex(node => node.getAttribute('data-sortable-id') === overId)
    return over >= 0 && Math.abs(over - shown.indexOf(placeholder)) === 1
  }, { activeId, overId }), { timeout }).toBe(true)
}

/**
 * Asserts the follow contract over the sampled frames. The activation window (pointer delta ≤ 12 px,
 * the sensor's 6 px plus one step's worth) is excluded because the visual does not exist yet.
 * `gap` additionally requires that at most one consecutive active frame has nothing under the cursor.
 */
export function assertFollow(frames: FollowFrame[], limit: number, { gap = false } = {}) {
  const active = frames.filter(frame => frame.delta !== null && frame.delta > 12)
  expect(active.length, 'sampled active frames').toBeGreaterThan(10)
  const errors = active.map(frame => frame.error).filter((error): error is number => typeof error === 'number')
  // Every active frame must have a measurable visual: a missing one is a dropped frame, not a pass.
  expect(errors.length, 'frames with a dragged visual').toBe(active.length)
  // A frame's commit can belong to the pointer position one frame earlier or later: input can be
  // processed after the frame callback but still painted in that frame, or the other way round.
  // Compare each frame against its neighbours' cursor too, so exactly one frame of skew is allowed;
  // a visual that stops following is many frames away from all three.
  const errorAgainst = (frame: FollowFrame, cursor: { x: number; y: number }) =>
    Math.hypot(frame.center!.x - (cursor.x - frame.grab!.x + frame.size!.w / 2), frame.center!.y - (cursor.y - frame.grab!.y + frame.size!.h / 2))
  const best = active.map(frame => {
    const index = frames.indexOf(frame)
    const cursors = [frames[index - 1]?.cursor, frame.cursor, frames[index + 1]?.cursor]
      .filter((cursor): cursor is { x: number; y: number } => !!cursor)
    return Math.min(...cursors.map(cursor => errorAgainst(frame, cursor)))
  })
  expect(Math.max(...best), 'max follow error').toBeLessThan(limit)
  expect(Math.max(...best)).toBeGreaterThanOrEqual(0)
  if (gap) {
    let run = 0, longest = 0
    for (const frame of active) { run = frame.visible ? 0 : run + 1; longest = Math.max(longest, run) }
    expect(longest, 'consecutive frames with nothing under the cursor').toBeLessThanOrEqual(1)
  }
  return Math.max(...best)
}
