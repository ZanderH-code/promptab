// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useAiConnection } from './ByokPanel'

afterEach(() => { localStorage.clear(); sessionStorage.clear() })

describe('useAiConnection keys', () => {
  it('keeps each provider\'s key to itself when switching', () => {
    const { result } = renderHook(() => useAiConnection())
    act(() => result.current.setKey('sk-ant-secret'))
    expect(result.current.ready).toBe(true)

    act(() => result.current.setProvider('openai'))
    expect(result.current.key).toBe('')
    expect(result.current.ready).toBe(false)

    act(() => result.current.setProvider('anthropic'))
    expect(result.current.key).toBe('sk-ant-secret')
    expect(result.current.ready).toBe(true)
  })

  it('keeps the remembered session key on the current provider\'s key', () => {
    const { result } = renderHook(() => useAiConnection())
    act(() => result.current.setRememberSession(true))
    act(() => result.current.setKey('sk-ant-secret'))
    expect(sessionStorage.getItem('promptab.ai.sessionKey')).toBe('sk-ant-secret')
    act(() => result.current.setProvider('openai'))
    expect(sessionStorage.getItem('promptab.ai.sessionKey')).toBeNull()
  })
})
