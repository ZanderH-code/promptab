import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { translate } from '../i18n'
import { GroupDialog, type GroupDialogState } from './GroupDialog'
import type { Group } from './ShortcutGrid'

afterEach(cleanup)
const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params)
const groups: Group[] = [{ id: 'a', name: 'First', collapsed: false, builtinName: 'quick-links', items: [] }, { id: 'b', name: 'Second', collapsed: false, items: [] }]

function Harness({ initial, onGroups }: { initial: GroupDialogState; onGroups: (update: (groups: Group[]) => Group[]) => void }) {
  const [dialog, setDialog] = useState<GroupDialogState | null>(initial)
  return dialog && <GroupDialog dialog={dialog} t={t} onChange={setDialog} onGroups={onGroups} />
}
const result = (onGroups: ReturnType<typeof vi.fn>) => (onGroups.mock.lastCall![0] as (current: Group[]) => Group[])(groups)

describe('GroupDialog', () => {
  it('names a new group, and explains an empty name instead of doing nothing', () => {
    const onGroups = vi.fn()
    render(<Harness initial={{ kind: 'name', value: '' }} onGroups={onGroups} />)
    const dialog = screen.getByRole('dialog', { name: 'Add group' })
    const field = within(dialog).getByRole('textbox', { name: 'Group name' })
    expect(field).toHaveFocus()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a group name.')
    expect(onGroups).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: ' Reading ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(result(onGroups).map(group => group.name)).toEqual(['First', 'Second', 'Reading'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renames a built-in group into a plain one, and Esc cancels', () => {
    const onGroups = vi.fn()
    render(<Harness initial={{ kind: 'name', id: 'a', value: 'Quick links' }} onGroups={onGroups} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Group name' }), { target: { value: 'Home' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(result(onGroups)[0]).toEqual({ id: 'a', name: 'Home', collapsed: false, items: [] })
    cleanup()
    render(<Harness initial={{ kind: 'name', id: 'a', value: 'x' }} onGroups={onGroups} />)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Group name' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onGroups).toHaveBeenCalledTimes(1)
  })

  it('deletes a group only once confirmed', () => {
    const onGroups = vi.fn()
    render(<Harness initial={{ kind: 'delete', id: 'b' }} onGroups={onGroups} />)
    const dialog = screen.getByRole('dialog', { name: 'Delete group' })
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toHaveFocus()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(result(onGroups).map(group => group.id)).toEqual(['a'])
  })
})
