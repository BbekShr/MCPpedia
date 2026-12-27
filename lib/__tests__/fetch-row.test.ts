import { describe, expect, it, vi } from 'vitest'
import { fetchRow } from '../fetch-row'

describe('fetchRow', () => {
  it('returns the row', async () => {
    await expect(fetchRow(async () => ({ data: { id: 1 }, error: null }), 't')).resolves.toEqual({ id: 1 })
  })

  it('returns null without retrying when no row matches', async () => {
    const q = vi.fn(async () => ({ data: null, error: { code: 'PGRST116', message: 'no rows' } }))
    await expect(fetchRow(q, 't')).resolves.toBeNull()
    expect(q).toHaveBeenCalledTimes(1)
  })

  it('returns null for the empty 200 Neon sends when no row matches', async () => {
    await expect(fetchRow(async () => ({ data: null, error: null }), 't')).resolves.toBeNull()
  })

  it('throws on any other error, so a database blip is never cached as a 404', async () => {
    const q = vi.fn(async () => ({ data: null, error: { code: '57014', message: 'timeout' } }))
    await expect(fetchRow(q, 'server page')).rejects.toThrow('server page query failed: timeout')
    expect(q).toHaveBeenCalledTimes(2)
  })

  it('recovers when the retry succeeds', async () => {
    const q = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'fetch failed' } })
      .mockResolvedValueOnce({ data: { id: 2 }, error: null })
    await expect(fetchRow(q, 't')).resolves.toEqual({ id: 2 })
  })
})
