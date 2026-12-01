import { extensionStorage } from './extension'

/** The small key/value area the sync runtime uses; extension storage or the page's own storage on the web. */
export type AsyncArea = {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
}

function webArea(storage: Storage): AsyncArea {
  return {
    async get(keys) {
      const names = keys === null ? Object.keys(storage) : Array.isArray(keys) ? keys : [keys]
      const values: Record<string, unknown> = {}
      for (const key of names) {
        const raw = storage.getItem(key)
        if (raw === null) continue
        try { values[key] = JSON.parse(raw) } catch { /* A foreign or half-written key is not ours to crash on. */ }
      }
      return values
    },
    async set(items) { for (const [key, value] of Object.entries(items)) storage.setItem(key, JSON.stringify(value)) },
    async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) storage.removeItem(key) },
  }
}

function wrap(area: { get(keys: string | string[] | null): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove?(keys: string | string[]): Promise<void> }): AsyncArea {
  return { get: keys => area.get(keys), set: items => area.set(items), remove: keys => area.remove ? area.remove(keys) : Promise.resolve() }
}

function webStorage(kind: 'local' | 'session'): Storage | undefined {
  try {
    const storage = kind === 'local' ? localStorage : sessionStorage
    return typeof storage === 'undefined' ? undefined : storage
  } catch { return undefined }
}

/** Local, persistent storage: extension `storage.local` or `localStorage` in the web app. */
export function appLocalArea(): AsyncArea | undefined {
  const area = extensionStorage()?.local
  if (area) return wrap(area)
  const storage = webStorage('local')
  return storage && webArea(storage)
}

/** Memory-only session storage: extension `storage.session` or `sessionStorage` in the web app. */
export function appSessionArea(): AsyncArea | undefined {
  const area = extensionStorage()?.session
  if (area) return wrap(area)
  const storage = webStorage('session')
  return storage && webArea(storage)
}
