import { RotateCcw } from 'lucide-react'
import { lazy, Suspense } from 'react'
import type { Translate } from '../../../i18n'
import { ProfileSection } from '../ProfileSection'
import { useConfirm } from '../ConfirmDialog'
import { countUnchangedStarterSites, removeUnchangedStarterSites } from '../../../core/starter-sites'
import type { Ctx, Item } from './shared'
import '../../../i18n/lazy'

const BackupSection = lazy(() => import('../BackupSection').then(module => ({ default: module.BackupSection })))
const BrowserBookmarkImport = lazy(() => import('../BrowserBookmarkImport').then(module => ({ default: module.BrowserBookmarkImport })))
const NightTabImport = lazy(() => import('../NightTabImport').then(module => ({ default: module.NightTabImport })))
const InfinityImport = lazy(() => import('../InfinityImport').then(module => ({ default: module.InfinityImport })))

function ResetAllButton({ t, onReset }: { t: Translate; onReset: () => void }) {
  const { confirm, dialog } = useConfirm()
  return <>
    <button type="button" className="sd-button sd-danger" onClick={async () => {
      if (await confirm({ title: t('settings.confirmReset'), body: t('settings.resetAllScope'), confirmLabel: t('settings.reset'), cancelLabel: t('common.cancel'), danger: true })) onReset()
    }}><RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />{t('settings.reset')}</button>
    {dialog}
  </>
}

export function dataItems(ctx: Ctx): Item[] {
  const { t, s, store, onError, onReset } = ctx
  return [
    { id: 'profiles', keys: ['profile.heading', 'profile.active', 'profile.new', 'profile.rename', 'profile.delete', 'profile.history', 'profile.archived'], node: <ProfileSection store={store} t={t} language={s.language} /> },
    { id: 'backup', keys: ['settings.data', 'settings.dataHint', 'settings.export', 'settings.import', 'backup.dropHint', 'backup.bookmarksMode', 'backup.cloudGuideTitle', 'backup.cloudGuideBody', 'backup.dropzone', 'backup.folderTitle', 'backup.folderLink'], node: <Suspense fallback={null}><BackupSection settings={s} t={t} onError={onError} store={store} /></Suspense> },
    { id: 'browser-bookmarks', keys: ['bookmarks.importTitle', 'bookmarks.importHint', 'bookmarks.chooseFolders', 'bookmarks.importSelected'], node: <Suspense fallback={null}><BrowserBookmarkImport ctx={ctx} /></Suspense> },
    { id: 'nighttab-import', keys: ['nighttab.title', 'nighttab.hint', 'nighttab.chooseFile'], node: <Suspense fallback={null}><NightTabImport ctx={ctx} /></Suspense> },
    { id: 'infinity-import', keys: ['infinity.title', 'infinity.hint', 'infinity.chooseFile'], node: <Suspense fallback={null}><InfinityImport ctx={ctx} /></Suspense> },
    ...(countUnchangedStarterSites(ctx.profile) ? [{ id: 'remove-starters', keys: ['settings.removeStarterSites'] as Item['keys'], node: <button type="button" className="sd-button" onClick={() => ctx.change(removeUnchangedStarterSites, 'import')}>{t('settings.removeStarterSites')}</button> }] : []),
    {
      id: 'reset-all', keys: ['settings.reset'],
      node: <ResetAllButton t={t} onReset={onReset} />,
    },
  ]
}
