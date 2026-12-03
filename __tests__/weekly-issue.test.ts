import { describe, it, expect } from 'vitest'
import {
  ALERT_MAX_ADVISORIES,
  ALERT_MIN_STARS,
  PICK_MEMORY,
  PATCH_ITEM_COUNT,
  buildPatchDigest,
  isPickEligible,
  pickFinding,
  rankPicks,
  selectAlertAdvisories,
  splitTrailingMeta,
  summarizeTools,
  type AdvisoryInput,
  type CatalogCounts,
  type PickCandidate,
} from '@/bots/lib/weekly-issue'

const candidate = (over: Partial<PickCandidate> = {}): PickCandidate => ({
  slug: 'good-server',
  github_stars: 5000,
  tool_count: 6,
  score_total: 90,
  cve_count: 0,
  github_url: 'https://github.com/example/good-server',
  starGain: 0,
  ...over,
})

describe('isPickEligible', () => {
  it('accepts a server with a repo, adoption, several tools and a clean record', () => {
    expect(isPickEligible(candidate())).toBe(true)
  })

  // The entry that led the old roundup five weeks running: a six-figure star
  // count on a one-tool server. Score alone (95) would have let it through.
  it('rejects a high-scoring one-tool server whatever its star count', () => {
    expect(isPickEligible(candidate({ tool_count: 1, github_stars: 487963, score_total: 95 }))).toBe(false)
  })

  it('rejects a day-old repo with a top score and no stars', () => {
    expect(isPickEligible(candidate({ github_stars: 1, score_total: 92 }))).toBe(false)
  })

  it('rejects a server with a recorded advisory or no repo', () => {
    expect(isPickEligible(candidate({ cve_count: 1 }))).toBe(false)
    expect(isPickEligible(candidate({ github_url: null }))).toBe(false)
  })
})

describe('rankPicks', () => {
  it('leads with the biggest star gain, then recent servers by stars', () => {
    const ranked = rankPicks(
      [candidate({ slug: 'a', starGain: 100 }), candidate({ slug: 'b', starGain: 400 })],
      [candidate({ slug: 'c', github_stars: 900 })],
      [],
    )
    expect(ranked.map(s => s.slug)).toEqual(['b', 'a', 'c'])
  })

  it('drops ineligible servers before ranking', () => {
    const ranked = rankPicks([candidate({ slug: 'thin', tool_count: 1, starGain: 9999 }), candidate({ slug: 'ok' })], [], [])
    expect(ranked.map(s => s.slug)).toEqual(['ok'])
  })

  it('never leads with a recent pick, but may still mention it', () => {
    const ranked = rankPicks(
      [candidate({ slug: 'last-week', starGain: 900 }), candidate({ slug: 'fresh', starGain: 100 })],
      [],
      ['last-week'],
    )
    expect(ranked[0].slug).toBe('fresh')
    expect(ranked.map(s => s.slug)).toContain('last-week')
  })

  it('returns nothing rather than repeat a lead', () => {
    expect(rankPicks([candidate({ slug: 'only' })], [], ['only'])).toEqual([])
  })

  it('lets a pick lead again once it ages out of memory', () => {
    const history = [...Array.from({ length: PICK_MEMORY }, (_, i) => `p${i}`), 'old']
    expect(rankPicks([candidate({ slug: 'old' })], [], history)[0].slug).toBe('old')
  })

  it('lists a server once even if it is both trending and recent', () => {
    const s = candidate({ slug: 'both', starGain: 50 })
    expect(rankPicks([s], [s], [])).toHaveLength(1)
  })
})

describe('buildPatchDigest', () => {
  const row = (over: Partial<AdvisoryInput> & { slug?: string; stars?: number; archived?: boolean } = {}): AdvisoryInput => ({
    id: over.id || 'row-1',
    cve_id: over.cve_id ?? null,
    severity: over.severity ?? 'high',
    title: over.title ?? 'A bug',
    fixed_version: over.fixed_version ?? null,
    servers: { slug: over.slug ?? 's1', name: 'S', github_stars: over.stars ?? 0, is_archived: over.archived ?? false },
  })

  it('orders affected servers by adoption, not by advisory count', () => {
    const digest = buildPatchDigest([
      ...Array.from({ length: 40 }, (_, i) => row({ id: `n${i}`, slug: 'nobody-runs-this', stars: 3, severity: 'critical' })),
      row({ id: 'p1', slug: 'widely-used', stars: 49000 }),
    ])
    expect(digest.items[0].slug).toBe('widely-used')
    expect(digest.totals).toEqual({ advisories: 41, servers: 2, critical: 40, high: 1 })
  })

  it('excludes archived servers from items and totals', () => {
    const digest = buildPatchDigest([row({ slug: 'gone', archived: true, severity: 'critical' }), row({ slug: 'live' })])
    expect(digest.items.map(i => i.slug)).toEqual(['live'])
    expect(digest.totals.advisories).toBe(1)
  })

  it('counts fixes and puts the critical advisory first', () => {
    const digest = buildPatchDigest([
      row({ id: 'a', severity: 'high', fixed_version: '1.0.1' }),
      row({ id: 'b', cve_id: 'CVE-2026-9', severity: 'critical', fixed_version: ' ' }),
    ])
    const item = digest.items[0]
    expect(item.withFix).toBe(1)
    expect(item.advisories[0].id).toBe('CVE-2026-9')
    expect(item.advisories[0].fixed_version).toBeNull()
  })

  it('caps the named servers and ignores lower severities', () => {
    const rows = Array.from({ length: PATCH_ITEM_COUNT + 4 }, (_, i) => row({ id: `r${i}`, slug: `s${i}`, stars: i }))
    const digest = buildPatchDigest([...rows, row({ id: 'm', slug: 'medium-only', severity: 'medium' })])
    expect(digest.items).toHaveLength(PATCH_ITEM_COUNT)
    expect(digest.totals.servers).toBe(PATCH_ITEM_COUNT + 4)
  })

  it('handles an empty week', () => {
    expect(buildPatchDigest([])).toEqual({ totals: { advisories: 0, servers: 0, critical: 0, high: 0 }, items: [] })
  })
})

describe('selectAlertAdvisories', () => {
  const adv = (id: string, stars: number | null, over: { archived?: boolean; slug?: string | null } = {}): AdvisoryInput => ({
    id,
    severity: 'critical',
    servers: { slug: over.slug === undefined ? `s-${id}` : over.slug, name: 'S', github_stars: stars, is_archived: over.archived ?? false },
  })

  it('drops advisories on servers below the adoption floor', () => {
    const kept = selectAlertAdvisories([adv('a', 3), adv('b', ALERT_MIN_STARS), adv('c', null), adv('d', 9000)])
    expect(kept.map(a => a.id)).toEqual(['b', 'd'])
  })

  it('drops archived servers and rows with no server', () => {
    const orphan: AdvisoryInput = { id: 'orphan', severity: 'high', servers: null }
    const kept = selectAlertAdvisories([adv('a', 5000, { archived: true }), orphan, adv('b', 5000, { slug: null }), adv('c', 5000)])
    expect(kept.map(a => a.id)).toEqual(['c'])
  })

  it('reads the server from an array-shaped join', () => {
    const joined: AdvisoryInput = { id: 'j', severity: 'high', servers: [{ slug: 'j', github_stars: 250, is_archived: false }] }
    expect(selectAlertAdvisories([joined])).toHaveLength(1)
  })

  it('caps the post after filtering, so low-adoption rows cannot use up the slots', () => {
    const noise = Array.from({ length: 50 }, (_, i) => adv(`n${i}`, 1))
    const real = Array.from({ length: ALERT_MAX_ADVISORIES + 4 }, (_, i) => adv(`r${i}`, 500))
    const kept = selectAlertAdvisories([...noise, ...real])
    expect(kept).toHaveLength(ALERT_MAX_ADVISORIES)
    expect(kept[0].id).toBe('r0')
  })
})

describe('pickFinding', () => {
  const counts: CatalogCounts = {
    total: 80183,
    newThisWeek: 5169,
    newScore80: 64,
    newStars50: 60,
    withTools: 11442,
    noRepo: 49347,
  }

  it('rotates to the finding after the last one used', () => {
    const first = pickFinding(counts, null)!
    const second = pickFinding(counts, first.key)!
    expect(second.key).not.toBe(first.key)
  })

  it('wraps round and never returns the same key twice in a row', () => {
    let last: string | null = null
    for (let i = 0; i < 8; i++) {
      const key: string = pickFinding(counts, last)!.key
      expect(key).not.toBe(last)
      last = key
    }
  })

  it('states the numbers it was given and computes the percentage itself', () => {
    const f = pickFinding(counts, 'new-signal')!
    expect(f.key).toBe('tools-listed')
    expect(f.statement).toContain('11,442 of the 80,183')
    expect(f.value).toBe('14%')
  })

  it('skips a finding the counts cannot support', () => {
    expect(pickFinding({ ...counts, newThisWeek: 0 }, 'no-repo')!.key).toBe('tools-listed')
    expect(pickFinding({ ...counts, total: 0, newThisWeek: 0 }, null)).toBeNull()
  })
})

describe('summarizeTools', () => {
  it('keeps name and a clamped description, and drops schemas', () => {
    const out = summarizeTools([{ name: 'search', description: 'x'.repeat(900), inputSchema: { type: 'object' } }])
    expect(out).toHaveLength(1)
    expect(Object.keys(out[0])).toEqual(['name', 'description'])
    expect(out[0].description.length).toBeLessThanOrEqual(220)
  })

  it('caps the list and tolerates junk', () => {
    expect(summarizeTools(Array.from({ length: 40 }, (_, i) => ({ name: `t${i}` })))).toHaveLength(12)
    expect(summarizeTools(null)).toEqual([])
    expect(summarizeTools([null, 'x', { name: 'ok' }])).toEqual([{ name: 'ok', description: '' }])
  })
})

describe('splitTrailingMeta', () => {
  const meta = '```json\n{"title":"T","description":"D","hook":"H"}\n```'
  const config = '```json\n{\n  "mcpServers": { "x": { "command": "uvx" } }\n}\n```'

  it('reads the metadata block and removes it from the body', () => {
    const out = splitTrailingMeta(`Body text.\n\n${meta}\n`)
    expect(out.meta).toEqual({ title: 'T', description: 'D', hook: 'H' })
    expect(out.body).toBe('Body text.')
  })

  // The regression this exists for: taking the FIRST json block parsed the
  // install config as the post's metadata and cut it out of the article.
  it('takes the last block as metadata and leaves an earlier json block in the body', () => {
    const out = splitTrailingMeta(`Intro.\n\n${config}\n\nMore.\n\n${meta}`)
    expect(out.meta?.title).toBe('T')
    expect(out.body).toContain('"command": "uvx"')
    expect(out.body).not.toContain('"hook"')
  })

  it('does not mistake a lone install config for metadata', () => {
    const out = splitTrailingMeta(`Intro.\n\n${config}`)
    expect(out.meta).toBeNull()
    expect(out.body).toContain('"command": "uvx"')
  })

  it('returns the body untouched when there is no json block', () => {
    expect(splitTrailingMeta('Just prose.')).toEqual({ body: 'Just prose.', meta: null })
  })
})
