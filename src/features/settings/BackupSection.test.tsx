// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaults } from '../../core/model'
import { translate } from '../../i18n'
import '../../i18n/lazy'

const analyzeBackup = vi.fn()
const exportBackup = vi.fn()

vi.mock('../../storage/backup-v2', () => ({
  createBackupV2Service: () => ({
    analyzeBackup,
    exportBackup,
    importPartial: vi.fn(),
    importBackup: vi.fn(),
    importFullIntoStore: vi.fn(),
  }),
}))

vi.mock('../../ui/download', () => ({ downloadJson: vi.fn() }))

vi.mock('../../app/useSettings', () => ({
  assets: {},
  createAppProfileStorage: () => ({ persistence: {} }),
  createAppThemeLibrary: () => ({}),
}))

vi.mock('./SyncSection', () => ({ SyncSection: () => null }))

import { BackupSection } from './BackupSection'

afterEach(() => {
  cleanup()
  analyzeBackup.mockReset()
  exportBackup.mockReset()
  delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker
})

describe('BackupSection', () => {
  it('shows the cloud-drive restore guide and supports dropping a backup file', async () => {
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('zh-CN', key, params)
    const backupJson = JSON.stringify({
      kind: 'promptab-backup',
      format: 2,
      exportedAt: '2026-11-01T10:00:00.000Z',
      profiles: [{
        meta: { id: 'p1' },
        background: { type: 'color' },
        bookmarks: { groups: [{ id: 'g1', items: [{ id: 's1' }, { id: 's2' }] }] },
      }],
    })
    analyzeBackup.mockResolvedValue({
      format: 2,
      activeProfileId: 'p1',
      incoming: [{ id: 'p1', name: 'Main' }],
      retained: [],
      archived: [],
      restored: [],
      assetCount: 0,
    })

    render(<BackupSection settings={{ ...defaults, language: 'zh-CN' }} t={t} onError={vi.fn()} />)

    expect(screen.getByText('从网盘或旧设备恢复')).toBeTruthy()
    const dropTarget = screen.getByRole('group', { name: translate('zh-CN', 'backup.dropLabel') })
    const file = new File([backupJson], 'promptab-2026-11-01.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => backupJson })

    fireEvent.drop(dropTarget, { dataTransfer: { types: ['Files'], files: [file] } })

    await waitFor(() => {
      expect(screen.getByText('promptab-2026-11-01.json')).toBeTruthy()
    })
    expect(screen.getByText(/2 个网站/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '恢复备份' })).toBeTruthy()
  })

  it('links a cloud-drive folder, lists backups newest-first, restores, and exports directly to the folder', async () => {
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('zh-CN', key, params)
    const backupJson = JSON.stringify({
      kind: 'promptab-backup',
      format: 2,
      exportedAt: '2026-11-28T10:00:00.000Z',
      profiles: [{
        meta: { id: 'p1' },
        background: { type: 'color' },
        bookmarks: { groups: [{ id: 'g1', items: [{ id: 's1' }] }] },
      }],
    })
    const newerFile = new File([backupJson], 'promptab-2026-11-28.json', { type: 'application/json', lastModified: 2000 })
    Object.defineProperty(newerFile, 'text', { value: async () => backupJson })
    const olderFile = new File([backupJson], 'promptab-2026-11-01.json', { type: 'application/json', lastModified: 1000 })
    Object.defineProperty(olderFile, 'text', { value: async () => backupJson })

    const written: Array<{ name: string; content: string }> = []
    const dirHandle = {
      name: 'PromptabBackups',
      queryPermission: vi.fn(async () => 'granted' as PermissionState),
      requestPermission: vi.fn(async () => 'granted' as PermissionState),
      async *values() {
        yield { kind: 'file' as const, name: 'notes.txt', getFile: async () => new File(['hi'], 'notes.txt') }
        yield { kind: 'file' as const, name: olderFile.name, getFile: async () => olderFile }
        yield { kind: 'file' as const, name: newerFile.name, getFile: async () => newerFile }
      },
      getFileHandle: vi.fn(async (name: string) => ({
        createWritable: async () => ({
          write: async (data: string) => { written.push({ name, content: data }) },
          close: async () => {},
        }),
      })),
    }

    ;(window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker = vi.fn(async () => dirHandle)
    analyzeBackup.mockResolvedValue({
      format: 2,
      activeProfileId: 'p1',
      incoming: [{ id: 'p1', name: 'Main' }],
      retained: [],
      archived: [],
      restored: [],
      assetCount: 0,
    })
    exportBackup.mockResolvedValue(backupJson)

    render(<BackupSection settings={{ ...defaults, language: 'zh-CN' }} t={t} onError={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '关联备份文件夹' }))

    await waitFor(() => {
      expect(screen.getByText('已关联文件夹：PromptabBackups')).toBeTruthy()
    })
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toContain('promptab-2026-11-28.json')
    expect(items[0].textContent).toContain('最新')
    expect(items[1].textContent).toContain('promptab-2026-11-01.json')

    fireEvent.click(screen.getAllByRole('button', { name: '选择恢复' })[0])
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '恢复备份' })).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: '导出到此文件夹' }))
    await waitFor(() => {
      expect(written).toHaveLength(1)
    })
    expect(written[0].name).toMatch(/^promptab-\d{4}-\d{2}-\d{2}\.json$/)
    expect(screen.getByRole('status').textContent).toContain('已保存备份到关联文件夹')
    expect(localStorage.getItem('promptab.lastBackupAt')).toBeTruthy()
  })

  it('omits duplicate heading and export button when embedded', () => {
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)
    render(<BackupSection settings={{ ...defaults, language: 'en' }} t={t} onError={vi.fn()} embedded />)
    expect(screen.queryByRole('heading', { name: 'Backup & import' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Export backup' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Import backup' })).toBeTruthy()
  })

  it('drops the Undo for a restore once a later export replaces the status', async () => {
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)
    const backupJson = JSON.stringify({ kind: 'promptab-backup', format: 2, exportedAt: '2026-11-01T10:00:00.000Z', profiles: [{ meta: { id: 'p1' }, background: { type: 'color' }, bookmarks: { groups: [] } }] })
    analyzeBackup.mockResolvedValue({ format: 2, activeProfileId: 'p1', incoming: [{ id: 'p1', name: 'Main' }], retained: [], archived: [], restored: [], assetCount: 0 })
    exportBackup.mockResolvedValue(backupJson)
    const store = { getState: () => ({ activeProfileId: 'p1', revision: 3 }) } as unknown as NonNullable<ComponentProps<typeof BackupSection>['store']>
    render(<BackupSection settings={{ ...defaults, language: 'en' }} t={t} onError={vi.fn()} store={store} />)

    const file = new File([backupJson], 'promptab-2026-11-01.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: async () => backupJson })
    fireEvent.drop(screen.getByRole('group', { name: translate('en', 'backup.dropLabel') }), { dataTransfer: { types: ['Files'], files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: translate('en', 'backup.restore') }))
    fireEvent.click(await screen.findByRole('button', { name: translate('en', 'common.continue') }))
    const undo = await screen.findByRole('button', { name: translate('en', 'undo.action') })
    expect(undo.className).toBe('sd-button')

    fireEvent.click(screen.getByRole('button', { name: translate('en', 'settings.export') }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(translate('en', 'backup.exported')))
    expect(screen.queryByRole('button', { name: translate('en', 'undo.action') })).toBeNull()
  })
})
