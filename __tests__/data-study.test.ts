import { describe, it, expect } from 'vitest'
import { validateSpec } from 'mayacharts'
import {
  MIN_HEADLINE_CHANGE,
  STUDIES,
  isNewsworthy,
  pickStudy,
  type StudyCounts,
} from '@/bots/lib/data-study'
import { extractNumbers, factCheck } from '@/bots/lib/fact-check'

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
  stars10Quiet90: 912,
  stars10Quiet365: 300,
  stars10NoCommitDate: 40,
  stars100Commit90: 1301,
  stars100Quiet90: 250,
  stars10WithAdvisories: 61,
  stars10WithAdvisoriesQuiet90: 12,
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

  it('accepts the count date in full, and no other date', () => {
    expect(factCheck(draft('On 3 December 2026, again as 2026-12-03, and December 3, 2026.'), sheet).ok).toBe(true)
    expect(factCheck(draft('Back on 17 April 2026 it was different.'), sheet).ok).toBe(false)
    expect(factCheck(draft('In 2026 this changed.'), sheet).ok).toBe(false)
  })

  it('accepts a date the sheet states in a label', () => {
    const growth = sheets.find(s => s.key === 'growth')!
    const body = `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\nOn 8 April 2026 there were 17,581.\n\n<Chart id="growth" />\n`
    expect(factCheck(body, growth)).toEqual({ ok: true, errors: [] })
  })

  describe('thresholds are not findings', () => {
    const m = sheets.find(s => s.key === 'maintenance')!
    const md = (text: string) => `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\n${text}\n\n<Chart id="last-commit" />\n`

    it('lets a threshold through with its own unit', () => {
      expect(factCheck(md('No commit for more than 90 days, or 365 days, among servers with 100 or more stars.'), m).ok).toBe(true)
    })

    it.each([
      ['a threshold as a percentage', 'Roughly 90% of popular servers are active.'],
      ['a threshold as a count', 'About 365 are critical.'],
      ['a number after a hyphen', 'Activity fell 12-48% this year.'],
      ['a number after "top-"', 'Among the top-5000 servers.'],
      ['a small percentage', 'Only 3% have a problem.'],
      ['a small ratio', 'About 9 in 10 are fine.'],
      ['a small multiple', 'That is 7x more.'],
      ['a small number of hundreds', 'Some 8 hundred servers.'],
      ['a number in inline code', 'The total is `81,234`.'],
      ['a number dressed as a list marker', '81234. servers exist'],
    ])('rejects %s', (_name, text) => {
      expect(factCheck(md(text), m).ok).toBe(false)
    })
  })

  describe('second review: units, dates and disguises', () => {
    const m = sheets.find(s => s.key === 'maintenance')!
    const md = (text: string) => `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\n${text}\n\n<Chart id="last-commit" />\n`

    it.each([
      ['a wrong day that contains the right one', 'On 13 December 2026 it changed.'],
      ['a wrong day before the right month', 'On 5 December 2026 it changed.'],
      ['an underscore-emphasised number', 'Roughly _55,000_ servers.'],
      ['an underscore-emphasised percentage', 'Some __97%__ are abandoned.'],
      ['per cent spelled out', 'About 5 per cent of them.'],
      ['pct', 'About 5 pct of them.'],
      ['percentage points', 'A gap of 8 percentage points.'],
      ['a ratio with of', 'About 9 of 10 are fine.'],
      ['a ratio with of every', 'About 9 of every 10 are fine.'],
      ['a hyphenated ratio', 'A 9-in-10 share.'],
      ['a fraction', 'About 9/10 of them.'],
      ['a multiplication sign', 'That is 7× more.'],
      ['a hyphenated multiple', 'A 5-times jump.'],
      ['a threshold as odds', 'They outnumber the rest 31 to 1.'],
      ['a threshold with no unit', 'A factor of 100 or more.'],
      ['a threshold with a spaced percent sign', 'Fully 90 % of servers.'],
      ['a count used as a percentage', 'Some 912% growth.'],
      ['a percentage used as a count', 'There are 22.2 servers.'],
      ['an unknown magnitude', 'Some 912 trillion requests.'],
      ['a leading-dot decimal', 'A ratio of .55 overall.'],
      ['fullwidth digits', 'Roughly ９０００ servers.'],
      ['a protocol-relative link', 'See [this](//evil.example.com).'],
      ['a bare URL', 'See https://evil.example.com for more.'],
      ['a reference-style link', 'See [this][1].\n\n[1]: /analytics'],
      ['a small derived gap', 'That is a gap of 6 points.'],
      ['a hyphenated small gap', 'That is a 6-point gap.'],
      ['one in every', 'Roughly 1 in every 5 servers.'],
      ['a factor', 'Larger by a factor of 5.'],
      ['a margin', 'A 3-to-1 margin.'],
      ['a colon ratio', 'A 3:1 ratio.'],
      ['thirds', 'About 2 thirds of servers.'],
      ['a fraction character', 'About ½ of servers.'],
      ['an ordinal wrong day', 'On 5th December 2026 it changed.'],
      ['an ordinal-of wrong day', 'On the 5th of December 2026 it changed.'],
      ['a borrowed unit', 'Only 90 servers went 30 days without a push.'],
      ['a borrowed unit across nouns', 'Some 100 servers have 10 stars.'],
      ['a threshold as a multiple', 'Popular servers have 100 times more stars.'],
      ['a threshold with extra words before its unit', 'Servers with 100 or more GitHub stars.'],
    ])('rejects %s', (_name, text) => {
      expect(factCheck(md(text), m).ok).toBe(false)
    })

    it('still accepts a threshold with a non-breaking space before its unit', () => {
      expect(factCheck(md('No commit for more than 90\u00a0days.'), m).ok).toBe(true)
    })

    it('reads a score threshold only with its unit', () => {
      const g = sheets.find(s => s.key === 'score-gap')!
      const gd = (text: string) => `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\n${text}\n\n<Chart id="score-gap" />\n`
      expect(factCheck(gd('Servers scoring 80 points or more out of 100 points, and under 50 points.'), g).ok).toBe(true)
      expect(factCheck(gd('That is 100 % of servers, 80 % of the rest, and 50.'), g).ok).toBe(false)
    })
  })

  it('counts quiet servers directly, so an undated server is not called abandoned', () => {
    const m = STUDIES.find(s => s.key === 'maintenance')!.build(counts, AS_OF)!
    const value = (id: string) => m.facts.find(f => f.id === id)?.value
    expect(value('quiet-90')).toBe(912)
    expect(value('no-date')).toBe(40)
    // 30-day + 31-90 + 91-365 + over-365 + undated accounts for every server once.
    const bars = (m.charts[0].spec.data as Array<{ servers: number }>).reduce((a, r) => a + r.servers, 0)
    expect(bars).toBe(2734 + (3317 - 2734) + (912 - 300) + 300 + 40)
  })

  it('drops a share whose denominator is zero instead of publishing 0%', () => {
    const none = STUDIES.find(s => s.key === 'maintenance')!.build({ ...counts, stars10WithAdvisories: 0, stars10WithAdvisoriesQuiet90: 0 }, AS_OF)!
    expect(none.facts.some(f => f.id === 'quiet-advisories-share')).toBe(false)
  })

  it('does not call a shrinking catalog growth', () => {
    expect(STUDIES.find(s => s.key === 'growth')!.build({ ...counts, total: 17000 }, AS_OF)).toBeNull()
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

  it('ignores digits in link targets and short list numbering', () => {
    const body = draft('See [the server](/s/server-12345).\n\n1. First\n2. Second')
    expect(factCheck(body, sheet).ok).toBe(true)
  })

  it('requires a KeyFindings block and a chart from the sheet', () => {
    expect(factCheck('No structure here at all.', sheet).errors).toEqual(
      expect.arrayContaining(['the article uses no <Chart>', 'the article needs exactly one <KeyFindings> block']),
    )
    expect(factCheck(draft('') + '<Chart id="made-up" />', sheet).errors).toContain('<Chart id="made-up"> is not a chart in the fact sheet')
  })

  it.each([
    ['a brace expression', '<Stat value={5} />'],
    ['a brace hidden in inline code', 'see \\`{process.env}\\` here'],
    ['a brace inside a code fence', '```js\nconst a = {}\n```'],
    ['an image', '<img src="x" />'],
    ['a meta refresh', '<meta http-equiv="refresh" content="0;url=https://evil.example" />'],
    ['a plain anchor', '<a href="https://evil.example">x</a>'],
    ['a component outside the allowlist', '<ServerCardMini slug="x" />'],
    ['a hand-written method box', '<Method asOf="2026-12-03">mine</Method>'],
    ['an export', 'export const x = 1'],
    ['an off-site link', '[source](https://evil.example/page)'],
    ['a javascript link', '[click](javascript:alert)'],
  ])('rejects %s', (_name, text) => {
    expect(factCheck(draft(text), sheet).ok).toBe(false)
  })

  it('allows the three study components and site-relative links', () => {
    const body = draft('<Callout type="info">A note.</Callout>\n\nSee [the data](/analytics).')
    expect(factCheck(body, sheet)).toEqual({ ok: true, errors: [] })
  })

  it('reads thousands separators, decimals and magnitudes', () => {
    expect(extractNumbers('80,183 and 5.3% and 2k and 1.5 million')).toEqual([80183, 5.3, 2000, 1500000])
    expect(extractNumbers('12-48% and top-5000')).toEqual([12, 48, 5000])
    expect(extractNumbers('v2 and H2 and 1.5')).toEqual([1.5])
    expect(extractNumbers('_55,000_ and .5')).toEqual([55000, 5])
  })

  it('passes the method box the pipeline appends', () => {
    for (const s of sheets) {
      const body = `Opening.\n\n<KeyFindings>\n\n- One.\n\n</KeyFindings>\n\n<Chart id="${s.charts[0].id}" />\n\n${s.method}\n\n${s.limits.join('\n')}`
      expect(factCheck(body, s)).toEqual({ ok: true, errors: [] })
    }
  })
})
