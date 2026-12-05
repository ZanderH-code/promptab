import { afterEach, describe, expect, it } from 'vitest'
import { appLocalArea } from './appStorage'

afterEach(() => { localStorage.clear() })

describe('web storage area', () => {
  it('skips a key whose JSON is corrupt instead of failing the whole read', async () => {
    localStorage.setItem('mnt.sync.enabled', 'true')
    localStorage.setItem('mnt.sync.base.v2', '{"half":')
    const area = appLocalArea()!
    await expect(area.get(['mnt.sync.enabled', 'mnt.sync.base.v2'])).resolves.toEqual({ 'mnt.sync.enabled': true })
  })
})
