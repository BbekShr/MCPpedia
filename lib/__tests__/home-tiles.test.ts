import { describe, it, expect } from 'vitest'
import {
  buildUseCaseTiles,
  buildCategoryTiles,
  pickTopFeatured,
  dedupeAdvisories,
  countOpenAdvisories,
  countBySeverity,
} from '../home-tiles'
import { CATEGORIES } from '../constants'
import { HOMEPAGE_USECASES } from '@/components/home/UseCases'

const ok = (data: unknown) => ({ data, error: null })
const failed = { data: null, error: { message: 'canceling statement due to statement timeout' } }

describe('buildUseCaseTiles', () => {
  it('returns null when the RPC errored', () => {
    expect(buildUseCaseTiles(failed)).toBeNull()
  })

  // The regression S81 exists to pin: a snapshot-backed RPC that has never been
  // seeded answers `{data: null, error: null}` — a SUCCESS. Mapping that through
  // `?? {}` produced six tiles all reading "0 servers".
  it('returns null for an unseeded snapshot (successful, data null)', () => {
    expect(buildUseCaseTiles(ok(null))).toBeNull()
  })

  it('returns null for an empty-but-successful result', () => {
    expect(buildUseCaseTiles(ok({}))).toBeNull()
  })

  it('never produces zero-count placeholder tiles for an absent aggregate', () => {
    for (const result of [failed, ok(null), ok({})]) {
      const tiles = buildUseCaseTiles(result)
      expect(tiles).toBeNull()
      expect(tiles?.some(t => t.count === 0)).toBeUndefined()
    }
  })

  it('maps a populated result onto every use-case tile with its real count', () => {
    const top = [{ slug: 'a', name: 'A', homepage_url: null, author_github: null }]
    const tiles = buildUseCaseTiles(
      ok({
        developers: { count: 1200, top },
        security: { count: 42, top: [] },
      }),
    )

    expect(tiles).toHaveLength(HOMEPAGE_USECASES.length)
    expect(tiles?.map(t => t.id)).toEqual(HOMEPAGE_USECASES.map(uc => uc.id))
    expect(tiles?.find(t => t.id === 'developers')).toMatchObject({
      count: 1200,
      top,
      title: 'Best for developers',
    })
    expect(tiles?.find(t => t.id === 'security')?.count).toBe(42)
    // A use case absent from a PRESENT aggregate genuinely has no servers.
    expect(tiles?.find(t => t.id === 'ai-agents')).toMatchObject({ count: 0, top: [] })
  })
})

describe('buildCategoryTiles', () => {
  it('returns null when the RPC errored', () => {
    expect(buildCategoryTiles(failed)).toBeNull()
  })

  it('returns null for an unseeded snapshot (successful, data null)', () => {
    expect(buildCategoryTiles(ok(null))).toBeNull()
  })

  it('returns null for an empty-but-successful result', () => {
    expect(buildCategoryTiles(ok({}))).toBeNull()
  })

  it('never produces zero-count placeholder tiles for an absent aggregate', () => {
    for (const result of [failed, ok(null), ok({})]) {
      const tiles = buildCategoryTiles(result)
      expect(tiles).toBeNull()
      expect(tiles?.some(t => t.count === 0)).toBeUndefined()
    }
  })

  it('projects a populated result onto the full canonical category list', () => {
    const [first, second, third, fourth] = CATEGORIES
    const tiles = buildCategoryTiles(
      ok({ [first]: 500, [second]: 300, [third]: 100, [fourth]: 10 }),
    )

    expect(tiles).toHaveLength(CATEGORIES.length)
    expect(tiles?.map(t => t.slug)).toEqual([...CATEGORIES])
    expect(tiles?.find(t => t.slug === first)?.count).toBe(500)
    // A category missing from a PRESENT aggregate has no servers — a real 0.
    expect(tiles?.find(t => t.slug === CATEGORIES[CATEGORIES.length - 1])?.count).toBe(0)
    // "Hot" is the top 3 non-empty by count, not the top 4.
    expect(tiles?.filter(t => t.hot).map(t => t.slug)).toEqual([first, second, third])
  })

  it('marks nothing hot when every category is empty', () => {
    const tiles = buildCategoryTiles(ok({ [CATEGORIES[0]]: 0 }))
    expect(tiles?.some(t => t.hot)).toBe(false)
  })
})

describe('pickTopFeatured', () => {
  const row = (slug: string, name: string, tagline: string | null = 'tag') => ({ slug, name, tagline })

  // The Editor's Picks bug: a repo that moved orgs is listed under both URLs,
  // both score 97, and the top-2 query showed the same project twice.
  it('drops a second row for a project already picked', () => {
    const picks = pickTopFeatured(
      [row('xcode', 'XcodeBuildMCP'), row('io-github-xcode', 'XcodeBuildMCP'), row('dbhub', 'DBHub')],
      null, 'mcppedia', 2,
    )
    expect(picks.map(p => p.slug)).toEqual(['xcode', 'dbhub'])
  })

  it('drops a candidate that duplicates the pinned server', () => {
    const picks = pickTopFeatured(
      [row('copy', 'MCPpedia'), row('dbhub', 'DBHub')],
      row('mcppedia', 'MCPpedia'), 'mcppedia', 2,
    )
    expect(picks.map(p => p.slug)).toEqual(['dbhub'])
  })

  it('drops the excluded slug and respects the count', () => {
    const picks = pickTopFeatured(
      [row('mcppedia', 'A'), row('b', 'B'), row('c', 'C'), row('d', 'D')],
      null, 'mcppedia', 2,
    )
    expect(picks.map(p => p.slug)).toEqual(['b', 'c'])
  })

  it('keeps different projects that share a name but not a tagline', () => {
    const picks = pickTopFeatured([row('a', 'mcp-server', 'one'), row('b', 'mcp-server', 'two')], null, 'x', 2)
    expect(picks).toHaveLength(2)
  })
})

describe('dedupeAdvisories', () => {
  const adv = (id: string, cve_id: string | null) => ({ id, cve_id, also_affects: 0 })

  it('keeps the first row per CVE and counts the repeats', () => {
    const out = dedupeAdvisories(
      [adv('1', 'CVE-1'), adv('2', 'CVE-1'), adv('3', 'CVE-2'), adv('4', 'CVE-1')],
      5,
    )
    expect(out.map(a => [a.id, a.also_affects])).toEqual([
      ['1', 2],
      ['3', 0],
    ])
  })

  it('treats rows without a CVE id as distinct, and stops at count', () => {
    const out = dedupeAdvisories([adv('1', null), adv('2', null), adv('3', 'CVE-3')], 2)
    expect(out.map(a => a.id)).toEqual(['1', '2'])
  })

  it('does not mutate its input', () => {
    const rows = [adv('1', 'CVE-1'), adv('2', 'CVE-1')]
    dedupeAdvisories(rows, 5)
    expect(rows[0].also_affects).toBe(0)
  })
})

describe('countOpenAdvisories', () => {
  it('counts each CVE once and each server once', () => {
    expect(
      countOpenAdvisories([
        { cve_id: 'CVE-1', server_id: 'a' },
        { cve_id: 'CVE-1', server_id: 'b' },
        { cve_id: 'CVE-2', server_id: 'a' },
        { cve_id: null, server_id: 'c' },
      ]),
    ).toEqual({ advisories: 3, servers: 3 })
  })
})

describe('pickTopFeatured with a list of pinned picks', () => {
  it('skips a candidate that duplicates any pinned pick, and returns none for count 0', () => {
    const s = (slug: string, name: string) => ({ slug, name, tagline: 't' })
    const pinned = [s('a', 'A'), s('b', 'B')]
    const candidates = [s('b2', 'B'), s('c', 'C')]
    expect(pickTopFeatured(candidates, pinned, 'x', 2).map(p => p.slug)).toEqual(['c'])
    expect(pickTopFeatured(candidates, pinned, 'x', 0)).toEqual([])
  })
})

describe('countBySeverity', () => {
  it('counts an advisory once, at the worst severity any row gives it', () => {
    const rows = [
      { cve_id: 'CVE-1', severity: 'medium' },
      { cve_id: 'CVE-1', severity: 'critical' },
      { cve_id: 'CVE-2', severity: 'low' },
      { cve_id: null, severity: 'high' },
      { cve_id: null, severity: 'high' },
      { cve_id: 'CVE-3', severity: 'something-new' },
    ]
    expect(countBySeverity(rows)).toEqual({ critical: 1, high: 2, medium: 0, low: 1, info: 1 })
  })

  it('sums to the distinct advisory count', () => {
    const rows = [
      { cve_id: 'CVE-1', severity: 'high', server_id: 'a' },
      { cve_id: 'CVE-1', severity: 'high', server_id: 'b' },
      { cve_id: 'CVE-2', severity: 'info', server_id: 'a' },
      { cve_id: null, severity: 'low', server_id: 'c' },
    ]
    const total = Object.values(countBySeverity(rows)).reduce((a, b) => a + b, 0)
    expect(total).toBe(countOpenAdvisories(rows).advisories)
  })
})
