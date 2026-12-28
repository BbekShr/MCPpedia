import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Row { slug: string; score_total: number; npm_package: string; [k: string]: unknown }
let rows: Row[] = []

// Serves the filtered set in sitemap order, honouring the keyset cursor and limit.
function table() {
  let after: { score: number; slug: string } | null = null
  let nullTail = false
  const page = (from: number, count: number) => {
    if (nullTail) return { data: [], error: null }
    const c = after
    const rest = c ? rows.filter(r => r.score_total < c.score || (r.score_total === c.score && r.slug > c.slug)) : rows
    return { data: rest.slice(from, from + count), error: null }
  }
  let limit = 1000
  const q = {
    select: () => q, eq: () => q, not: () => q, order: () => q, lte: () => q, gt: () => q,
    is: () => { nullTail = true; return q },
    or: (f: string) => {
      const m = f.match(/^score_total\.lt\.(\d+),.*slug\.gt\."([^"]+)"/)
      if (m) after = { score: Number(m[1]), slug: m[2] }
      return q
    },
    limit: (n: number) => { limit = n; return q },
    range: async (a: number, b: number) => page(a, b - a + 1),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(page(0, limit)).then(ok),
  }
  return q
}
vi.mock('../supabase/admin', () => ({ createAdminClient: () => ({ from: table }) }))

import { fetchServerChunk, SERVER_CHUNK_SIZE } from '../sitemap-shared'

describe('fetchServerChunk when the gate drops rows the filter returned', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_NEON_DATA_API_URL', 'https://db.test')
    vi.stubEnv('NEON_SERVICE_ROLE_KEY', 'test')
    // Every tenth row claims a package that is not its own.
    rows = Array.from({ length: SERVER_CHUNK_SIZE + 500 }, (_, i) => ({
      slug: `s-${String(i).padStart(6, '0')}`,
      score_total: 50,
      is_archived: false,
      has_description: true,
      github_stars: 0,
      github_url: 'https://github.com/acme/acme-mcp',
      npm_package: i % 10 === 0 ? 'wrangler' : 'acme-mcp',
      npm_weekly_downloads: 5000,
    }))
  })
  afterEach(() => vi.unstubAllEnvs())

  it('lists every indexable server exactly once across shards', async () => {
    const urls = [...await fetchServerChunk(0), ...await fetchServerChunk(1)].map(e => e.url)
    const expected = rows.filter(r => r.npm_package === 'acme-mcp').length
    expect(new Set(urls).size).toBe(urls.length)
    expect(urls.length).toBe(expected)
  })
})
