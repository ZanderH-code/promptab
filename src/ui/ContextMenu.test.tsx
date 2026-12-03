// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'

afterEach(cleanup)

function setup() {
  const onClose = vi.fn()
  const onSelect = vi.fn()
  const outside = document.body.appendChild(document.createElement('button'))
  render(<ContextMenu x={10} y={10} items={[{ label: 'Edit', onSelect }, { label: 'Delete', onSelect: vi.fn() }]} onClose={onClose} returnFocus={outside} />)
  return { onClose, onSelect, outside, item: screen.getByRole('menuitem', { name: 'Edit' }) }
}

describe('ContextMenu dismissal', () => {
  it('closes on a press outside, not inside', () => {
    const { onClose, outside, item } = setup()
    fireEvent.pointerDown(item)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(outside)
    expect(onClose).toHaveBeenCalledTimes(1)
    outside.remove()
  })

  it('closes on Tab outside a folder dialog, not on arrow navigation between items', () => {
    const { onClose, outside, item } = setup()
    expect(item).toHaveFocus()
    fireEvent.keyDown(item, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Delete' }), { key: 'Tab' })
    expect(onClose).toHaveBeenCalledTimes(1)
    outside.remove()
  })

  it('closes on Escape, returns focus and keeps Escape from reaching other listeners', () => {
    const { onClose, outside, item } = setup()
    const later = vi.fn()
    window.addEventListener('keydown', later)
    fireEvent.keyDown(item, { key: 'Escape' })
    window.removeEventListener('keydown', later)
    expect(onClose).toHaveBeenCalled()
    expect(outside).toHaveFocus()
    expect(later).not.toHaveBeenCalled()
    outside.remove()
  })
})
