import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchNpmDownloads } from '../npm'

const answer = (status: number, body: unknown = {}) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })))

describe('fetchNpmDownloads', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns the weekly figure, including a real zero', async () => {
    answer(200, { downloads: 1234 })
    expect(await fetchNpmDownloads('a-mcp')).toBe(1234)
    answer(200, { downloads: 0 })
    expect(await fetchNpmDownloads('a-mcp')).toBe(0)
  })

  it('reads a missing package as zero', async () => {
    answer(404)
    expect(await fetchNpmDownloads('a-mcp')).toBe(0)
  })

  it('returns null, not zero, when npm fails', async () => {
    answer(429)
    expect(await fetchNpmDownloads('a-mcp')).toBeNull()
    answer(200, { error: 'unexpected' })
    expect(await fetchNpmDownloads('a-mcp')).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    expect(await fetchNpmDownloads('a-mcp')).toBeNull()
  })
})
