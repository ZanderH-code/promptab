import type { StoreApi } from 'zustand/vanilla'
import type { Settings } from '../../core/model'
import { syncText, type SyncMessage } from '../../core/syncMessages'
import type { ProfileStore } from '../../store/profile'
import { syncActions, useSyncStatus } from '../../app/syncRuntime'
import { useConfirm } from './ConfirmDialog'

type Props = { settings: Settings; store?: StoreApi<ProfileStore> }

/** One Google sign-in, then either restore or back up; afterwards sync runs without prompts. */
export function SyncSection({ settings, store }: Props) {
  const status = useSyncStatus()
  const { confirm, dialog } = useConfirm()
  const text = (key: SyncMessage, params?: Record<string, string | number>) => syncText(settings.language, key, params)
  const profiles = store ? Object.keys(store.getState().profiles).length : 1
  const choice = status.choice
  const disabled = !status.ready || status.busy || !status.available || !store
  const confirmThen = (message: SyncMessage, label: SyncMessage, action: () => void) => confirm({
    title: text(message), confirmLabel: text(label), cancelLabel: text('cancel'), danger: true,
  }, action)
  const content = (
    <section aria-labelledby="sync-heading" aria-busy={status.busy}>
      <h3 id="sync-heading">{text('title')}</h3>
      <p>{text('hint')}</p>
      {status.ready && !status.available && <p role="note">{text('unavailable')}</p>}
      {choice && <>
        <p className="sync-summary">
          <span>{text('thisDevice', { profiles })}</span>
          <span>{text('cloudCopy', { profiles: choice.profiles, date: new Date(choice.updatedAt).toLocaleString(settings.language) })}</span>
        </p>
        {status.needsSignIn && <p role="note">{text('reauth')} <button type="button" className="sd-button" disabled={disabled} onClick={() => void syncActions.signIn()}>{text('signIn')}</button></p>}
        <div className="sync-choice">
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void confirmThen('restoreConfirm', 'restore', () => void syncActions.restore())}>{text('restore')}</button>
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void confirmThen('backupConfirm', 'backup', () => void syncActions.backup())}>{text('backup')}</button>
        </div>
        <div className="sync-actions">
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void syncActions.signOut()}>{text('signOut')}</button>
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void confirmThen('deleteConfirm', 'deleteCloud', () => void syncActions.deleteCloud())}>{text('deleteCloud')}</button>
        </div>
      </>}
      {!choice && status.enabled && <>
        <p>{text('on')}</p>
        {status.needsSignIn && <p role="note">{text('reauth')} <button type="button" className="sd-button" disabled={disabled} onClick={() => void syncActions.signIn()}>{text('signIn')}</button></p>}
        <div className="sync-actions">
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void syncActions.signOut()}>{text('signOut')}</button>
          <button type="button" className="sd-button" disabled={disabled} onClick={() => void confirmThen('deleteConfirm', 'deleteCloud', () => void syncActions.deleteCloud())}>{text('deleteCloud')}</button>
        </div>
      </>}
      {!choice && !status.enabled && status.available && <div className="sync-actions">
        <button type="button" className="sd-button" data-primary disabled={disabled} onClick={() => void syncActions.signIn()}>{text('signIn')}</button>
        {/* Signed out, this signs in first, then deletes; the click itself starts the Google prompt. */}
        <button type="button" className="sd-button" disabled={disabled} onClick={() => void confirmThen('deleteConfirm', 'deleteCloud', () => void syncActions.deleteCloud())}>{text('deleteCloud')}</button>
      </div>}
      {dialog}
    </section>
  )
  if (status.ready && !status.available) {
    return (
      <details className="wb-disclosure">
        <summary>{text('title')}</summary>
        <div className="wb-disclosure-body">{content}</div>
      </details>
    )
  }
  return content
}
