export interface FolderBackupEntry {
  name: string
  lastModified: number
  size: number
  file: File
}

type PermissionMode = 'read' | 'readwrite'

export interface BackupDirectoryHandle {
  name: string
  queryPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>
  requestPermission?: (descriptor?: { mode?: PermissionMode }) => Promise<PermissionState>
  values: () => AsyncIterable<{ kind: 'file' | 'directory'; name: string; getFile?: () => Promise<File> }>
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<{
    createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>
  }>
}

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { id?: string; mode?: PermissionMode }) => Promise<BackupDirectoryHandle>
}

const DB_NAME = 'promptab-backup-folder'
const STORE_NAME = 'handles'
const HANDLE_KEY = 'dir'
const BACKUP_FILE_RE = /^promptab.*\.json$/i

export function supportsBackupFolder(): boolean {
  return typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function'
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open backup folder database'))
  })
}

export async function loadSavedBackupFolder(): Promise<BackupDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY)
      req.onsuccess = () => resolve((req.result as BackupDirectoryHandle | undefined) ?? null)
      req.onerror = () => reject(req.error)
      tx.oncomplete = () => db.close()
    })
  } catch {
    return null
  }
}

async function saveBackupFolder(handle: BackupDirectoryHandle): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error) }
  })
}

export async function clearBackupFolder(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(HANDLE_KEY)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); reject(tx.error) }
    })
  } catch {
    // Ignore cleanup errors when storage is unavailable.
  }
}

export async function pickBackupFolder(): Promise<BackupDirectoryHandle | null> {
  const picker = (window as PickerWindow).showDirectoryPicker
  if (!picker) return null
  try {
    const handle = await picker({ id: 'promptab-backup', mode: 'readwrite' })
    await saveBackupFolder(handle).catch(() => {})
    return handle
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    throw error
  }
}

export async function queryFolderPermission(handle: BackupDirectoryHandle, mode: PermissionMode = 'read'): Promise<PermissionState> {
  if (!handle.queryPermission) return 'granted'
  return handle.queryPermission({ mode })
}

export async function ensureFolderPermission(handle: BackupDirectoryHandle, mode: PermissionMode = 'read'): Promise<boolean> {
  if ((await queryFolderPermission(handle, mode)) === 'granted') return true
  if (!handle.requestPermission) return false
  return (await handle.requestPermission({ mode })) === 'granted'
}

export async function listFolderBackups(handle: BackupDirectoryHandle): Promise<FolderBackupEntry[]> {
  const entries: FolderBackupEntry[] = []
  for await (const item of handle.values()) {
    if (item.kind !== 'file' || !BACKUP_FILE_RE.test(item.name) || !item.getFile) continue
    const file = await item.getFile()
    entries.push({
      name: item.name,
      lastModified: file.lastModified,
      size: file.size,
      file,
    })
  }
  entries.sort((a, b) => b.lastModified - a.lastModified || b.name.localeCompare(a.name))
  return entries
}

export async function saveBackupToFolder(handle: BackupDirectoryHandle, fileName: string, json: string): Promise<void> {
  const fileHandle = await handle.getFileHandle(fileName, { create: true })
  const writable = await fileHandle.createWritable()
  await writable.write(json)
  await writable.close()
}
