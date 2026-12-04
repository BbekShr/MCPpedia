import { describe, it, expect } from 'vitest'
import { validateSpec } from 'mayacharts'
import {
  MIN_HEADLINE_CHANGE,
  STUDIES,
  isNewsworthy,
  pickStudy,
  renderMethod,
  type StudyCounts,
} from '@/bots/lib/data-study'
import { allowedNumbers, extractNumbers, factCheck } from '@/bots/lib/fact-check'

// The catalog as counted on 2026-12-03 (see the post of that date), plus
// plausible values for the counts that post did not publish.
const counts: StudyCounts = {
  total: 80183,
  withRepo: 30836,
  noRepoRemote: 26472,
  stars1: 11487,
  stars10: 4269,
  stars100: 1559,
  stars1000: 423,
  stars10000: 90,
  score80: 5643,
  score80UnderStars10: 4503,
  stars100ScoreUnder50: 375,
  stars10Commit30: 2734,
  stars10Commit90: 3317,
  stars10Commit365: 4010,
  stars10NoCommitDate: 40,
  stars100Commit90: 1301,
  stars10WithAdvisories: 61,
  stars10WithAdvisoriesCommit90: 49,
  added30: 20327,
  added30Stars10: 412,
  withAdvisories: 77,
  withAdvisoriesStars100: 36,
  openCritical: 12,
  openHigh: 58,
  openMedium: 91,
  openLow: 23,
  history: [
    { date: '2026-04-08', total: 17581 },
    { date: '2026-04-09', total: 17640 },
    { date: '2026-11-02', total: 59856 },
    { date: '2026-12-01', total: 79100 },
  ],
}
const AS_OF = '2026-12-03'
const sheets = STUDIES.map(s => s.build(counts, AS_OF)!)

describe('study fact sheets', () => {
  it('every study builds from a full set of counts', () => {
    expect(sheets.every(Boolean)).toBe(true)
    expect(sheets.map(s => s.key)).toEqual(STUDIES.map(s => s.key))
  })

  it.each(sheets.map(s => [s.key, s] as const))('%s: every chart is a spec mayaCharts accepts', (_key, sheet) => {
    expect(sheet.charts.length).toBeGreaterThan(0)
    for (const chart of sheet.charts) {
      expect(() => validateSpec(chart.spec as never)).not.toThrow()
    }
  })

  it.each(sheets.map(s => [s.key, s] as const))('%s: every chart value is also a stated fact', (_key, sheet) => {
    const facts = new Set(sheet.facts.map(f => f.value))
    for (const chart of sheet.charts) {
      for (const row of chart.spec.data as Array<Record<string, unknown>>) {
        for (const v of Object.values(row)) if (typeof v === 'number') expect(facts.has(v)).toBe(true)
      }
    }
  })

  it('computes shares to one decimal place', () => {
    const adoption = sheets.find(s => s.key === 'adoption')!
    expect(adoption.facts.find(f => f.id === 'tier-share-2')?.value).toBe(5.3)
    expect(adoption.facts.find(f => f.id === 'tier-share-0')?.value).toBe(38.5)
  })

  it('takes one growth point per month, the first snapshot in it', () => {
    const growth = sheets.find(s => s.key === 'growth')!
    expect(growth.charts[0].spec.data).toEqual([
      { date: '2026-04-08', servers: 17581 },
      { date: '2026-11-02', servers: 59856 },
      { date: '2026-12-01', servers: 79100 },
    ])
  })

  it('returns null when the data is too thin to say anything', () => {
    const empty: StudyCounts = { ...counts, total: 0, withRepo: 0, stars10: 0, score80: 0, openCritical: 0, openHigh: 0, openMedium: 0, openLow: 0, history: [] }
    expect(STUDIES.map(s => s.build(empty, AS_OF))).toEqual(STUDIES.map(() => null))
  })
})

describe('pickStudy', () => {
  it('starts the rotation after the last study run', () => {
    expect(pickStudy(counts, AS_OF, {}, null)?.key).toBe(STUDIES[0].key)
    expect(pickStudy(counts, AS_OF, {}, STUDIES[0].key)?.key).toBe(STUDIES[1].key)
    expect(pickStudy(counts, AS_OF, {}, STUDIES[STUDIES.length - 1].key)?.key).toBe(STUDIES[0].key)
  })

  it('skips a study whose headline has not moved since it last ran', () => {
    const next = STUDIES[1]
    const unchanged = { [next.key]: { date: '2026-11-05', headline: next.build(counts, AS_OF)!.headline } }
    expect(pickStudy(counts, AS_OF, unchanged, STUDIES[0].key)?.key).toBe(STUDIES[2].key)
  })

  it('publishes nothing when no study has anything new', () => {
    const all = Object.fromEntries(sheets.map(s => [s.key, { date: '2026-11-05', headline: s.headline }]))
    expect(pickStudy(counts, AS_OF, all, null)).toBeNull()
  })

  it('treats a move of MIN_HEADLINE_CHANGE as news, and less as a repeat', () => {
    const sheet = sheets[0]
    const before = (factor: number) => ({ date: '2026-11-05', headline: sheet.headline / factor })
    expect(isNewsworthy(sheet, before(1 + MIN_HEADLINE_CHANGE * 2))).toBe(true)
    expect(isNewsworthy(sheet, before(1 + MIN_HEADLINE_CHANGE / 2))).toBe(false)
    expect(isNewsworthy(sheet, undefined)).toBe(true)
  })
})

describe('factCheck', () => {
  const sheet = sheets.find(s => s.key === 'adoption')!
  const draft = (text: string) => `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\n${text}\n\n<Chart id="star-tiers" />\n`

  it('passes a draft that uses the sheet numbers as written', () => {
    const body = draft('The catalog holds 80,183 servers and 4,269 have 10 or more stars, which is 5.3%. I made three changes.')
    expect(factCheck(body, sheet, ['80,183 MCP servers, 4,269 with ten stars'])).toEqual({ ok: true, errors: [] })
  })

  it('accepts the count date however it is written', () => {
    expect(factCheck(draft('On 3 December 2026, and again as 2026-12-03.'), sheet).ok).toBe(true)
  })

  it.each([
    ['a rounded figure', 'About 80,000 servers.', '80000'],
    ['a magnitude word', 'Roughly 80k servers.', '80000'],
    ['a share the writer worked out', 'That is 94% of the catalog.', '94'],
    ['a number from nowhere', 'Last year there were 1,234.', '1234'],
    ['a rounded percentage', 'Only 38% link to a repository.', '38'],
  ])('rejects %s', (_name, text, bad) => {
    const result = factCheck(draft(text), sheet)
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toContain(bad)
  })

  it('checks the title, description and hook too', () => {
    expect(factCheck(draft('Fine.'), sheet, ['90,000 MCP servers']).ok).toBe(false)
  })

  it('ignores digits that are not claims: links, code and list numbering', () => {
    const body = draft('See [the server](/s/server-12345) and `port 8080`.\n\n1. First\n2. Second\n\n```json\n{"n": 999}\n```')
    expect(factCheck(body, sheet).ok).toBe(true)
  })

  it('requires a KeyFindings block and a chart from the sheet', () => {
    expect(factCheck('No structure here at all.', sheet).errors).toEqual(
      expect.arrayContaining(['the article uses no <Chart>', 'the article needs exactly one <KeyFindings> block']),
    )
    expect(factCheck(draft('') + '<Chart id="made-up" />', sheet).errors).toContain('<Chart id="made-up"> is not a chart in the fact sheet')
  })

  it('rejects braces, raw HTML and a hand-written method box', () => {
    expect(factCheck(draft('<Stat value={5} />'), sheet).ok).toBe(false)
    expect(factCheck(draft('<img src="x" />'), sheet).ok).toBe(false)
    expect(factCheck(draft('<Method asOf="2026-12-03">mine</Method>'), sheet).ok).toBe(false)
  })

  it('reads thousands separators, decimals and magnitudes', () => {
    expect(extractNumbers('80,183 and 5.3% and 2k and 1.5 million')).toEqual([80183, 5.3, 2000, 1500000])
    expect(extractNumbers('CVE-2026-77316 and v2 and H2')).toEqual([])
  })

  it('allows every number the method box will print', () => {
    for (const s of sheets) {
      const allowed = allowedNumbers(s)
      for (const n of extractNumbers(renderMethod(s))) {
        if (n > 10) expect(allowed.has(String(n))).toBe(true)
      }
    }
  })
})
