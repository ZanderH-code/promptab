import type { Translate } from '../i18n'
import { FormDialog } from '../ui/FormDialog'
import type { Group } from './ShortcutGrid'
import '../i18n/lazy'

/** Naming a group (a new one when `id` is absent) or confirming its delete. */
export type GroupDialogState = { kind: 'name'; id?: string; value: string; invalid?: boolean } | { kind: 'delete'; id: string }

export function GroupDialog({ dialog, t, onChange, onGroups }: {
  dialog: GroupDialogState; t: Translate
  onChange: (dialog: GroupDialogState | null) => void
  onGroups: (update: (groups: Group[]) => Group[]) => void
}) {
  const submit = () => {
    if (dialog.kind === 'delete') onGroups(current => current.filter(group => group.id !== dialog.id))
    else {
      const name = dialog.value.trim()
      if (!name) { onChange({ ...dialog, invalid: true }); return }
      if (dialog.id) onGroups(current => current.map(group => { if (group.id !== dialog.id) return group; const { builtinName: _builtinName, ...rest } = group; return { ...rest, name } }))
      else onGroups(current => [...current, { id: crypto.randomUUID(), name, collapsed: false, items: [] }])
    }
    onChange(null)
  }
  const naming = dialog.kind === 'name'
  return <FormDialog
    title={t(naming ? (dialog.id ? 'groups.rename' : 'groups.add') : 'groups.delete')}
    cancelLabel={t('common.cancel')} submitLabel={t(naming ? 'groups.save' : 'groups.confirm')} danger={!naming} focusSubmit={!naming}
    onCancel={() => onChange(null)} onSubmit={submit}>
    {naming
      ? <><label className="stack">{t('groups.name')}<input autoFocus maxLength={60} value={dialog.value} aria-invalid={dialog.invalid || undefined} aria-describedby={dialog.invalid ? 'group-name-error' : undefined} onChange={event => onChange({ ...dialog, value: event.target.value, invalid: false })} /></label>
        {dialog.invalid && <small id="group-name-error" role="alert" className="mnt-form-error">{t('groups.nameRequired')}</small>}</>
      : <p>{t('groups.confirmDelete')}</p>}
  </FormDialog>
}
