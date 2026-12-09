import { Copy, Download, RotateCcw, Shield } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { ProfileSection } from '../ProfileSection'
import { countUnchangedStarterSites, removeUnchangedStarterSites } from '../../../core/starter-sites'
import { toMessageRef } from '../../../i18n'
import { isExtensionEnvironment } from '../../../platform/extension'
import { useLastBackup } from '../lastBackup'
import type { Ctx, Item } from './shared'
import '../../../i18n/lazy'

const BackupSection = lazy(() => import('../BackupSection').then(module => ({ default: module.BackupSection })))
const BrowserBookmarkImport = lazy(() => import('../BrowserBookmarkImport').then(module => ({ default: module.BrowserBookmarkImport })))
const NightTabImport = lazy(() => import('../NightTabImport').then(module => ({ default: module.NightTabImport })))
const InfinityImport = lazy(() => import('../InfinityImport').then(module => ({ default: module.InfinityImport })))

function LocalBackupExportCard({ ctx }: { ctx: Ctx }) {
  const { t, s, onQuickBackup, onCopyBackup, onError } = ctx
  const lastBackup = useLastBackup()
  const [copied, setCopied] = useState(false)
  const formatted = lastBackup ? new Date(lastBackup).toLocaleString(s.language) : t('wb.section.lastBackupNever')
  return (
    <section className="wb-card" data-anchor="export" aria-labelledby="wb-export-title">
      <h3 id="wb-export-title" className="wb-card-title">{t('wb.section.exportTitle')}</h3>
      <p>{t('settings.dataHint')}</p>
      <button type="button" className="sd-button sd-primary sd-full" onClick={() => onQuickBackup?.()}>
        <Download size={14} strokeWidth={2} aria-hidden="true" />
        <span>{t('settings.export')}</span>
      </button>
      <button type="button" className="sd-button sd-full" onClick={() => { setCopied(false); onCopyBackup?.().then(() => setCopied(true), error => onError(toMessageRef(error, 'error.export'))) }}>
        <Copy size={14} strokeWidth={2} aria-hidden="true" />
        <span>{t('backup.copy')}</span>
      </button>
      {copied && <p role="status">{t('backup.copied')}</p>}
      <div className="wb-meta-line">{t('wb.section.lastBackup', { time: formatted })}</div>
    </section>
  )
}

function SafetyAndResetCard({ ctx }: { ctx: Ctx }) {
  const { t, safe, onToggleSafeMode, onReset } = ctx
  const [armed, setArmed] = useState(false)
  return (
    <section className="wb-card" data-anchor="safety" aria-labelledby="wb-safety-title">
      <h3 id="wb-safety-title" className="wb-card-title">{t('wb.section.safetyTitle')}</h3>
      <div className="sd-row">
        <div className="sd-label">
          <span>{t('wb.safeMode')}</span>
          <small>{t('wb.safeModeDesc')}</small>
        </div>
        <button
          type="button"
          className="wb-btn-icon"
          aria-pressed={safe}
          onClick={() => onToggleSafeMode?.()}
        >
          <Shield size={14} strokeWidth={2} aria-hidden="true" />
          <span>{t(safe ? 'wb.safeDisable' : 'wb.safeEnable')}</span>
        </button>
      </div>
      <div style={{ borderTop: '1px solid var(--wb-border)', paddingTop: 10 }}>
        {!armed ? (
          <button type="button" className="sd-button sd-danger sd-full" onClick={() => setArmed(true)}>
            <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{t('wb.resetStep1')}</span>
          </button>
        ) : (
          <div className="wb-reset-guard" role="region" aria-label={t('wb.resetStep1')}>
            <p>{t('wb.resetConfirmMsg')}</p>
            <div className="wb-reset-actions">
              <button type="button" className="sd-button" onClick={() => setArmed(false)}>{t('common.cancel')}</button>
              <button type="button" className="wb-reset-confirm-btn" onClick={() => { setArmed(false); onReset() }}>{t('wb.resetConfirmBtn')}</button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

export function dataItems(ctx: Ctx): Item[] {
  const { t, s, store, onError } = ctx
  const extension = isExtensionEnvironment()
  const bookmarkImportNode = (
    <Suspense fallback={<p role="status">{t('wb.loading')}</p>}>
      <BrowserBookmarkImport ctx={ctx} />
    </Suspense>
  )

  return [
    {
      id: 'local-backup-export',
      keys: ['wb.section.exportTitle', 'settings.export', 'settings.dataHint', 'wb.section.lastBackup'],
      node: <LocalBackupExportCard ctx={ctx} />,
    },
    {
      id: 'backup',
      keys: ['settings.data', 'settings.dataHint', 'settings.export', 'settings.import', 'backup.dropHint', 'backup.bookmarksMode', 'backup.cloudGuideTitle', 'backup.cloudGuideBody', 'backup.dropzone', 'backup.folderTitle', 'backup.folderLink'],
      node: (
        <section className="wb-card" data-anchor="data" aria-label={t('wb.section.restoreTitle')}>
          <h3 className="wb-card-title">{t('wb.section.restoreTitle')}</h3>
          <Suspense fallback={<p role="status">{t('wb.loading')}</p>}><BackupSection settings={s} t={t} onError={onError} store={store} initialFile={ctx.restoreFile} embedded /></Suspense>
          <Suspense fallback={null}><NightTabImport ctx={ctx} /></Suspense>
          <Suspense fallback={null}><InfinityImport ctx={ctx} /></Suspense>
          {extension ? bookmarkImportNode : (
            <details className="wb-disclosure" open={ctx.searching || undefined}>
              <summary>{t('wb.section.extensionOnly')}</summary>
              <div className="wb-disclosure-body">{bookmarkImportNode}</div>
            </details>
          )}
          {countUnchangedStarterSites(ctx.profile) > 0 && (
            <button type="button" className="sd-button" onClick={() => ctx.change(removeUnchangedStarterSites, 'import')}>{t('settings.removeStarterSites')}</button>
          )}
        </section>
      ),
    },
    {
      id: 'profiles',
      keys: ['profile.heading', 'profile.active', 'profile.new', 'profile.rename', 'profile.delete', 'profile.history', 'profile.archived'],
      node: (
        <section className="wb-card" data-anchor="profiles" aria-label={t('wb.section.profilesTitle')}>
          <ProfileSection store={store} t={t} language={s.language} />
        </section>
      ),
    },
    {
      id: 'reset-all',
      keys: ['settings.reset', 'wb.resetStep1', 'wb.safeMode', 'wb.section.safetyTitle'],
      node: <SafetyAndResetCard ctx={ctx} />,
    },
  ]
}
