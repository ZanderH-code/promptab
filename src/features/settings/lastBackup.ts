import { useSyncExternalStore } from 'react'

const KEY = 'promptab.lastBackupAt'
const listeners = new Set<() => void>()

export function readLastBackup(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function recordLastBackup(iso = new Date().toISOString()) {
  try {
    localStorage.setItem(KEY, iso)
  } catch { /* ignore unavailable storage */ }
  for (const listener of listeners) listener()
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange)
  return () => { listeners.delete(onChange) }
}

export function useLastBackup(): string | null {
  return useSyncExternalStore(subscribe, readLastBackup, () => null)
}
