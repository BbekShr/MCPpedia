import { describe, it, expect, vi, afterEach } from 'vitest'
import { crossesIndexFloor, revalidatePaths } from '@/bots/lib/revalidate'
import { INDEX_MIN_STARS } from '@/lib/seo'

describe('crossesIndexFloor', () => {
  it('is true when a star write reaches or leaves the indexing floor', () => {
    expect(crossesIndexFloor(INDEX_MIN_STARS - 1, INDEX_MIN_STARS)).toBe(true)
    expect(crossesIndexFloor(INDEX_MIN_STARS, INDEX_MIN_STARS - 1)).toBe(true)
    expect(crossesIndexFloor(5000, 0)).toBe(true)
  })

  it('is false when the write stays on one side', () => {
    expect(crossesIndexFloor(0, INDEX_MIN_STARS - 1)).toBe(false)
    expect(crossesIndexFloor(INDEX_MIN_STARS, 90000)).toBe(false)
  })

  it('treats missing stars as zero', () => {
    expect(crossesIndexFloor(null, undefined)).toBe(false)
    expect(crossesIndexFloor(null, INDEX_MIN_STARS)).toBe(true)
  })
})

describe('revalidatePaths', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sends nothing without the secret', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('SITE_URL', 'https://example.test')
    vi.stubEnv('REVALIDATE_SECRET', '')
    await revalidatePaths(['/s/a'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('batches to the endpoint limit of 200 paths', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('SITE_URL', 'https://example.test/')
    vi.stubEnv('REVALIDATE_SECRET', 'test-secret')
    await revalidatePaths(Array.from({ length: 450 }, (_, i) => `/s/s${i}`))
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][0]).toBe('https://example.test/api/revalidate')
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).paths).toHaveLength(50)
  })

  it('does not throw when the site is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    vi.stubEnv('SITE_URL', 'https://example.test')
    vi.stubEnv('REVALIDATE_SECRET', 'test-secret')
    await expect(revalidatePaths(['/s/a'])).resolves.toBeUndefined()
  })
})
