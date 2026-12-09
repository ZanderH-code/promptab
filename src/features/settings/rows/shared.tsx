import type { ReactNode } from 'react'
import type { StoreApi } from 'zustand/vanilla'
import type { Settings } from '../../../core/model'
import type { ProfileV2 } from '../../../core/schema/profile'
import type { MessageKey, MessageRef, Translate } from '../../../i18n'
import type { ChangeKind } from '../../../store/history'
import type { ProfileStore } from '../../../store/profile'
import { Dropdown } from '../../../ui/Dropdown'
import type { ThemeMode } from '../themeApi'

export const TABS = ['ai', 'canvas', 'backup'] as const
export type TabId = (typeof TABS)[number]

/** One searchable setting. `keys` are the localized labels (including option names) the search matches against. */
export type Item = { id: string; group?: MessageKey; card?: MessageKey; anchor?: string; keys: MessageKey[]; words?: string[]; node: ReactNode }

export type Ctx = {
  t: Translate
  s: Settings
  searching?: boolean
  initialAnchor?: string
  wallpaperUrl?: string
  profile: ProfileV2
  mode: ThemeMode
  store: StoreApi<ProfileStore>
  change: (update: (profile: ProfileV2) => ProfileV2, kind?: ChangeKind) => void
  patch: (changes: Partial<Settings>) => void
  onWallpaperFile: (file?: File) => void
  onWallpaperFiles: (files: File[]) => void
  onWallpaperVideoFile: (file?: File) => void
  onWallpaperRemove: () => void
  onReset: () => void
  onError: (error: MessageRef) => void
  safe: boolean
  onToggleSafeMode?: () => void
  onQuickBackup?: () => void
  /** Copies a backup to the clipboard; call it from the click (Firefox needs the gesture). */
  onCopyBackup?: () => Promise<void>
  onApplyPreview: () => void
  layoutDrafts?: Partial<Record<'base' | 'narrow', Partial<Record<'areas' | 'columns' | 'rows', string>>>>
  onLayoutDraftsChange?: (drafts: NonNullable<Ctx['layoutDrafts']>) => void
  onGridCommit?: (profile: ProfileV2) => void
  movedWidgets?: string[]
  onMovedWidgets?: (messages: string[]) => void
  /** Widget cards whose open state the user has changed, keyed by card id. */
  widgetCards?: Record<string, boolean>
  onWidgetCardsChange?: (cards: Record<string, boolean>) => void
  /** The default profile for this language: rows compare against it and reset to it. */
  defaults?: ProfileV2 | null
  /** A backup file picked outside settings, shown in the restore card for one click. */
  restoreFile?: File
}

export const touch = (profile: ProfileV2): ProfileV2 => ({ ...profile, meta: { ...profile.meta, updatedAt: new Date().toISOString() } })

export function Select({ ctx, label, value, options, onChange, wide, id }: { ctx: Ctx; label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; wide?: boolean; id?: string }) {
  return <Dropdown theme={ctx.mode} workbench label={label} value={value} options={options} onChange={onChange} fullWidth={wide} id={id} />
}
