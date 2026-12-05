import { describe, expect, it, vi } from 'vitest'

describe('loading the gesture engine', () => {
  it('fetches the chunk again after a failed load', async () => {
    let attempts = 0
    vi.doMock('./engine', () => {
      if (++attempts === 1) throw new Error('offline')
      return { loaded: true }
    })
    const { loadEngine } = await import('./store')
    await expect(loadEngine()).rejects.toThrow()
    await expect(loadEngine()).resolves.toMatchObject({ loaded: true })
    vi.doUnmock('./engine')
  })
})
