// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaults } from '../../core/model'

const sync = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  actions: { signIn: vi.fn(), restore: vi.fn(), backup: vi.fn(), undo: vi.fn(), signOut: vi.fn(), deleteCloud: vi.fn(), dismiss: vi.fn() },
}))

vi.mock('../../app/syncRuntime', () => ({ useSyncStatus: () => sync.status, syncActions: sync.actions }))

import { SyncSection } from './SyncSection'

const store = { getState: () => ({ profiles: { main: {} } }) } as unknown as Parameters<typeof SyncSection>[0]['store']

const renderSection = (status: Record<string, unknown>) => {
  sync.status = { available: true, ready: true, enabled: false, busy: false, needsSignIn: false, status: null, canUndo: false, choice: null, authMode: 'redirect', ...status }
  return render(<SyncSection settings={{ ...defaults, language: 'en' }} store={store} />)
}

const choice = { updatedAt: '2026-02-01T00:00:00.000Z', profiles: 1, themes: 0 }

beforeEach(() => {
  for (const action of Object.values(sync.actions)) action.mockReset()
})

afterEach(cleanup)

describe('SyncSection', () => {
  it('offers another sign-in from the choice screen after the session expired', () => {
    renderSection({ choice, needsSignIn: true })
    const note = screen.getByRole('note')
    expect(note).toHaveTextContent('Google Drive sync is paused until you sign in again.')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))
    expect(sync.actions.signIn).toHaveBeenCalledTimes(1)
  })

  it('disables the choice buttons until this tab is ready and not busy', () => {
    renderSection({ choice, ready: false })
    expect(screen.getByRole('button', { name: 'Restore from cloud' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back up to cloud' })).toBeDisabled()
    cleanup()
    renderSection({ choice, busy: true })
    expect(screen.getByRole('button', { name: 'Restore from cloud' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back up to cloud' })).toBeDisabled()
  })

  it('runs the confirmed command inside the confirm click, before any await', () => {
    renderSection({})
    fireEvent.click(screen.getByRole('button', { name: 'Delete Google Drive data' }))
    const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete Google Drive data' })
    // Dispatch a native click so no React Testing Library act() wrapper can flush microtasks first:
    // Firefox only grants the user gesture while the click handler is still on the stack.
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(sync.actions.deleteCloud).toHaveBeenCalledTimes(1)
  })
})
