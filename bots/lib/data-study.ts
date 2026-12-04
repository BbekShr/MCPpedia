/**
 * Data studies: the monthly post that answers one question from the catalog.
 *
 * Everything here is pure. bots/generate-blog.ts runs the count queries and
 * hands the numbers in; a study turns them into a FACT SHEET: the only numbers
 * the writer may use, the chart specs drawn from those same numbers, and the
 * limits of the data. bots/lib/fact-check.ts then rejects any draft that
 * states a number the sheet does not contain.
 *
 * The model never writes a chart spec and never does arithmetic. If a share,
 * a difference or a "one in N" is worth saying, it is computed here and listed
 * as a fact.
 */

export interface Fact {
  id: string
  /** What was counted, in words the writer can reuse. */
  label: string
  value: number
  unit: 'count' | 'percent' | 'ratio'
}

/** A mayaCharts spec plus the caption around it. Stored in post frontmatter. */
export interface StudyChart {
  id: string
  title: string
  /** One sentence saying what the chart shows, for the figure caption. */
  caption: string
  spec: Record<string, unknown>
}

export interface FactSheet {
  key: string
  question: string
  /** ISO date the counts were taken. */
  asOf: string
  /** The one number this study turns on; drives the repeat check. */
  headline: number
  facts: Fact[]
  charts: StudyChart[]
  method: string
  limits: string[]
}

/** Head counts over active (non-archived) servers, taken on one day. */
export interface StudyCounts {
  total: number
  withRepo: number
  /** No github_url, but a remote_url: a hosted endpoint with no linked source. */
  noRepoRemote: number
  stars1: number
  stars10: number
  stars100: number
  stars1000: number
  stars10000: number
  score80: number
  score80UnderStars10: number
  stars100ScoreUnder50: number
  /** Of servers with 10+ stars: last commit within N days. */
  stars10Commit30: number
  stars10Commit90: number
  /**
   * Of servers with 10+ stars: last commit MORE than N days ago. Counted
   * directly, never by subtraction, so a server with no commit date on record
   * is in neither the active nor the quiet group.
   */
  stars10Quiet90: number
  stars10Quiet365: number
  /** Of servers with 10+ stars: no last-commit date on record at all. */
  stars10NoCommitDate: number
  stars100Commit90: number
  stars100Quiet90: number
  /** Of servers with 10+ stars: at least one recorded advisory. */
  stars10WithAdvisories: number
  stars10WithAdvisoriesQuiet90: number
  added30: number
  added30Stars10: number
  withAdvisories: number
  withAdvisoriesStars100: number
  /** Open advisories on active servers, by severity. */
  openCritical: number
  openHigh: number
  openMedium: number
  openLow: number
  /** daily_metrics rows, oldest first. */
  history: Array<{ date: string; total: number }>
}

export interface StudyRecord {
  date: string
  headline: number
}

/** A repeat of a study must move its headline number at least this much. */
export const MIN_HEADLINE_CHANGE = 0.05

const pct = (n: number, d: number): number => Math.round((n / d) * 1000) / 10
const count = (id: string, label: string, value: number): Fact => ({ id, label, value, unit: 'count' })
/** A share of nothing is not 0%, it is not a fact: null, and dropped by `facts`. */
const share = (id: string, label: string, n: number, d: number): Fact | null =>
  d > 0 ? { id, label, value: pct(n, d), unit: 'percent' } : null
const facts = (...list: Array<Fact | null>): Fact[] => list.filter((f): f is Fact => f !== null)

const SHARED_LIMITS = [
  'All counts exclude archived entries.',
  'Star counts belong to a whole repository. When an MCP server is one part of a larger project, the stars are for the project.',
  'Some star counts are attached to the wrong repository, so star figures are an upper bound on adoption.',
]

const METHOD = 'Counted from the MCPpedia catalog, which syncs the official MCP registry on a schedule. Each figure is a single count query over servers that are not archived.'

function bar(id: string, title: string, caption: string, x: string, y: string, yTitle: string, data: Array<Record<string, unknown>>): StudyChart {
  return {
    id,
    title,
    caption,
    spec: { type: 'bar', horizontal: true, x, y, titles: { [y]: yTitle }, labels: true, data },
  }
}

type Builder = (c: StudyCounts, asOf: string) => FactSheet | null

const adoption: Builder = (c, asOf) => {
  if (c.total === 0 || c.withRepo === 0) return null
  const tiers: Array<[string, number]> = [
    ['Has a repository', c.withRepo],
    ['1 or more stars', c.stars1],
    ['10 or more stars', c.stars10],
    ['100 or more stars', c.stars100],
    ['1,000 or more stars', c.stars1000],
    ['10,000 or more stars', c.stars10000],
  ]
  return {
    key: 'adoption',
    question: 'How many MCP servers show any sign that someone uses them?',
    asOf,
    headline: c.stars10,
    facts: facts(      count('total', 'servers in the catalog', c.total),
      count('with-repo', 'servers that link to a GitHub repository', c.withRepo),
      count('repo-zero-stars', 'servers with a repository and zero stars', c.withRepo - c.stars1),
      ...tiers.slice(1).map(([label, n], i) => count(`tier-${i}`, `servers with ${label}`, n)),
      ...tiers.map(([label, n], i) => share(`tier-share-${i}`, `share of the catalog: ${label}`, n, c.total)),
      share('under-10-share', 'share of the catalog with fewer than 10 stars or no repository', c.total - c.stars10, c.total),
      count('added-30', 'servers added in the last 30 days', c.added30),
      count('added-30-stars-10', 'servers added in the last 30 days that have 10 or more stars', c.added30Stars10),
    ),
    charts: [
      bar('star-tiers', 'Servers by GitHub stars', 'Each bar counts the servers at or above that star level.', 'tier', 'servers', 'Servers',
        tiers.map(([tier, servers]) => ({ tier, servers }))),
    ],
    method: METHOD,
    limits: [...SHARED_LIMITS, 'Stars are a weak measure of use. Install counts would be better, and the npm download figures in the catalog are not reliable enough to publish.'],
  }
}

const source: Builder = (c, asOf) => {
  if (c.total === 0) return null
  const noRepo = c.total - c.withRepo
  return {
    key: 'source',
    question: 'How much of the MCP catalog can you read the source for before you connect an agent to it?',
    asOf,
    headline: noRepo,
    facts: facts(      count('total', 'servers in the catalog', c.total),
      count('with-repo', 'servers that link to a GitHub repository', c.withRepo),
      count('no-repo', 'servers with no repository on record', noRepo),
      share('no-repo-share', 'share of the catalog with no repository on record', noRepo, c.total),
      share('with-repo-share', 'share of the catalog that links to a repository', c.withRepo, c.total),
      count('no-repo-remote', 'servers with no repository that are registered as a hosted endpoint', c.noRepoRemote),
      share('no-repo-remote-share', 'share of the no-repository servers that are hosted endpoints', c.noRepoRemote, noRepo),
      count('no-repo-other', 'servers with no repository and no hosted endpoint on record', noRepo - c.noRepoRemote),
    ),
    charts: [
      bar('source', 'Can you read the code?', 'Servers in the catalog by whether a source repository is on record.', 'kind', 'servers', 'Servers', [
        { kind: 'Links to a repository', servers: c.withRepo },
        { kind: 'Hosted endpoint, no repository', servers: c.noRepoRemote },
        { kind: 'No repository, no endpoint', servers: noRepo - c.noRepoRemote },
      ]),
    ],
    method: METHOD,
    limits: [
      'All counts exclude archived entries.',
      '"No repository on record" means the catalog has no link. Some of those servers may have public code that the registry entry does not mention.',
      'A linked repository is not proof that the published package was built from it.',
    ],
  }
}

const scoreGap: Builder = (c, asOf) => {
  if (c.total === 0 || c.score80 === 0) return null
  return {
    key: 'score-gap',
    question: 'Does a high MCPpedia score mean anyone uses the server?',
    asOf,
    headline: c.score80UnderStars10,
    facts: facts(      count('total', 'servers in the catalog', c.total),
      count('score-80', 'servers that score 80 points or more out of 100 points', c.score80),
      count('score-80-under-10', 'servers that score 80 points or more and have fewer than 10 stars', c.score80UnderStars10),
      share('score-80-under-10-share', 'share of the servers scoring 80 points or more that have fewer than 10 stars', c.score80UnderStars10, c.score80),
      count('score-80-adopted', 'servers that score 80 points or more and have 10 or more stars', c.score80 - c.score80UnderStars10),
      count('stars-100', 'servers with 100 or more stars', c.stars100),
      count('stars-100-under-50', 'servers with 100 or more stars that score under 50 points', c.stars100ScoreUnder50),
      share('stars-100-under-50-share', 'share of the 100-star servers that score under 50 points', c.stars100ScoreUnder50, c.stars100),
    ),
    charts: [
      bar('score-gap', 'High score, low adoption', 'Servers scoring 80 points or more, split by whether they have 10 or more stars.', 'group', 'servers', 'Servers', [
        { group: '80 points or more, fewer than 10 stars', servers: c.score80UnderStars10 },
        { group: '80 points or more, 10 or more stars', servers: c.score80 - c.score80UnderStars10 },
        { group: '100 or more stars, under 50 points', servers: c.stars100ScoreUnder50 },
      ]),
    ],
    method: `${METHOD} The score runs from 0 to 100 points and is built from security, maintenance, efficiency, documentation and compatibility.`,
    limits: [...SHARED_LIMITS, 'The score rewards what can be measured from a repository: a license, recent commits, a clear README. It does not measure use.'],
  }
}

const maintenance: Builder = (c, asOf) => {
  if (c.stars10 === 0 || c.stars100 === 0) return null
  const ages = [
    { age: 'Last 30 days', servers: c.stars10Commit30 },
    { age: '31 to 90 days', servers: c.stars10Commit90 - c.stars10Commit30 },
    { age: '91 to 365 days', servers: c.stars10Quiet90 - c.stars10Quiet365 },
    { age: 'More than 365 days', servers: c.stars10Quiet365 },
  ]
  if (c.stars10NoCommitDate > 0) ages.push({ age: 'No date on record', servers: c.stars10NoCommitDate })
  return {
    key: 'maintenance',
    question: 'Of the MCP servers people use, how many are still maintained?',
    asOf,
    headline: c.stars10Quiet90,
    facts: facts(
      count('stars-10', 'servers with 10 or more stars', c.stars10),
      count('commit-30', 'of those, servers with a commit in the last 30 days', c.stars10Commit30),
      share('commit-30-share', 'share of the 10-star servers with a commit in the last 30 days', c.stars10Commit30, c.stars10),
      count('commit-31-90', 'of those, servers whose last commit was 31 to 90 days ago', c.stars10Commit90 - c.stars10Commit30),
      count('commit-91-365', 'of those, servers whose last commit was 91 to 365 days ago', c.stars10Quiet90 - c.stars10Quiet365),
      count('quiet-90', 'of those, servers with no commit for more than 90 days', c.stars10Quiet90),
      share('quiet-90-share', 'share of the 10-star servers with no commit for more than 90 days', c.stars10Quiet90, c.stars10),
      count('quiet-365', 'of those, servers with no commit for more than 365 days', c.stars10Quiet365),
      count('no-date', 'servers with 10 or more stars that have no commit date on record (in none of the groups above)', c.stars10NoCommitDate),
      share('commit-90-share', 'share of the 10-star servers with a commit in the last 90 days', c.stars10Commit90, c.stars10),
      count('stars-100', 'servers with 100 or more stars', c.stars100),
      count('stars-100-commit-90', 'servers with 100 or more stars and a commit in the last 90 days', c.stars100Commit90),
      share('stars-100-commit-90-share', 'share of the 100-star servers with a commit in the last 90 days', c.stars100Commit90, c.stars100),
      count('stars-100-quiet-90', 'servers with 100 or more stars and no commit for more than 90 days', c.stars100Quiet90),
      count('stars-10-advisories', 'servers with 10 or more stars that carry at least one recorded advisory', c.stars10WithAdvisories),
      count('quiet-advisories', 'servers with 10 or more stars, a recorded advisory, and no commit for more than 90 days', c.stars10WithAdvisoriesQuiet90),
      share('quiet-advisories-share', 'share of the 10-star servers with an advisory that have had no commit for more than 90 days', c.stars10WithAdvisoriesQuiet90, c.stars10WithAdvisories),
    ),
    charts: [
      bar('last-commit', 'Last commit, servers with 10 or more stars', 'Servers with 10 or more GitHub stars, by how long ago the repository last had a commit.', 'age', 'servers', 'Servers', ages),
      {
        id: 'active-share',
        title: 'Share with a commit in the last 90 days',
        caption: 'The share of servers whose repository had a commit in the last 90 days, at two levels of adoption.',
        spec: {
          type: 'bar', horizontal: true, x: 'group', y: 'share', titles: { share: 'Active in the last 90 days' }, labels: true,
          format: { share: '{value}%' }, yDomain: [0, 100],
          data: [
            { group: '10 or more stars', share: pct(c.stars10Commit90, c.stars10) },
            { group: '100 or more stars', share: pct(c.stars100Commit90, c.stars100) },
          ],
        },
      },
    ],
    method: `${METHOD} "Last commit" is the last-push date GitHub reports for the linked repository.`,
    limits: [
      ...SHARED_LIMITS,
      'A quiet repository is not always an abandoned one. A small server that does one thing may simply be finished.',
      'The commit date is for the whole repository, so a busy monorepo can hide a server nobody has touched.',
      'The last-push date counts a push to any branch, and the catalog refreshes it in rotation, so a date can lag by a few days.',
    ],
  }
}

const advisories: Builder = (c, asOf) => {
  const open = c.openCritical + c.openHigh + c.openMedium + c.openLow
  if (c.total === 0 || open === 0) return null
  return {
    key: 'advisories',
    question: 'Where do the known security advisories in the MCP catalog sit?',
    asOf,
    headline: c.withAdvisories,
    facts: facts(      count('total', 'servers in the catalog', c.total),
      count('with-repo', 'servers that link to a GitHub repository', c.withRepo),
      count('no-repo', 'servers with no repository on record', c.total - c.withRepo),
      count('with-advisories', 'servers with at least one recorded advisory', c.withAdvisories),
      share('with-advisories-share', 'share of the catalog with at least one recorded advisory', c.withAdvisories, c.total),
      count('with-advisories-100', 'servers with an advisory that also have 100 or more stars', c.withAdvisoriesStars100),
      count('open', 'open advisories on active servers', open),
      count('open-critical', 'open advisories rated critical', c.openCritical),
      count('open-high', 'open advisories rated high', c.openHigh),
      count('open-medium', 'open advisories rated medium', c.openMedium),
      count('open-low', 'open advisories rated low', c.openLow),
      share('open-critical-high-share', 'share of open advisories rated critical or high', c.openCritical + c.openHigh, open),
    ),
    charts: [
      bar('severity', 'Open advisories by severity', 'Open security advisories recorded against active servers in the catalog.', 'severity', 'advisories', 'Open advisories', [
        { severity: 'Critical', advisories: c.openCritical },
        { severity: 'High', advisories: c.openHigh },
        { severity: 'Medium', advisories: c.openMedium },
        { severity: 'Low', advisories: c.openLow },
      ]),
    ],
    method: `${METHOD} Advisories come from public vulnerability databases, matched to a server through its repository and its dependencies.`,
    limits: [
      'All counts exclude archived entries.',
      'A server with no repository has no dependency list to check, so it cannot appear in these counts. A low number says what gets scanned, not what is safe.',
      'Many advisories name a dependency, such as an imaging or HTTP library, and not the server\'s own code.',
    ],
  }
}

const growth: Builder = (c, asOf) => {
  // One point per calendar month: the first snapshot taken in it.
  const monthly = new Map<string, { date: string; total: number }>()
  for (const row of c.history) {
    const month = row.date.slice(0, 7)
    if (row.total > 0 && !monthly.has(month)) monthly.set(month, row)
  }
  const points = [...monthly.values()]
  const first = points[0]
  // A catalog smaller than its first snapshot means entries were merged or
  // removed in bulk; "growth" is the wrong story for that month.
  if (points.length < 3 || c.total <= first.total) return null
  return {
    key: 'growth',
    question: 'How fast is the MCP catalog growing, and is the growth adoption?',
    asOf,
    headline: c.added30,
    facts: facts(      count('total', 'servers in the catalog', c.total),
      count('first-total', `servers in the catalog on ${first.date}`, first.total),
      count('grown', `servers the catalog has grown by since ${first.date}`, c.total - first.total),
      count('added-30', 'servers added in the last 30 days', c.added30),
      count('added-30-stars-10', 'servers added in the last 30 days that have 10 or more stars', c.added30Stars10),
      share('added-30-stars-10-share', 'share of the servers added in the last 30 days that have 10 or more stars', c.added30Stars10, c.added30),
      count('stars-10', 'servers in the whole catalog with 10 or more stars', c.stars10),
      share('stars-10-share', 'share of the whole catalog with 10 or more stars', c.stars10, c.total),
      ...points.map((p, i) => count(`month-${i}`, `servers in the catalog on ${p.date}`, p.total)),
    ),
    charts: [
      {
        id: 'growth',
        title: 'Servers in the catalog',
        caption: 'Active servers in the MCPpedia catalog, taken from the first daily snapshot of each month.',
        spec: { type: 'line', x: 'date', y: 'servers', titles: { servers: 'Servers' }, data: points.map(p => ({ date: p.date, servers: p.total })) },
      },
    ],
    method: `${METHOD} The monthly totals are from the daily snapshot the site keeps of its own catalog.`,
    limits: [
      ...SHARED_LIMITS,
      'The catalog total also moves when duplicate entries are merged, so a month-to-month change is not purely new servers.',
      'Growth here is growth of this catalog. It follows the official registry, and servers published elsewhere are not counted.',
    ],
  }
}

/** Rotation order. A study is skipped when its data is thin or it would repeat itself. */
export const STUDIES: Array<{ key: string; build: Builder }> = [
  { key: 'source', build: source },
  { key: 'maintenance', build: maintenance },
  { key: 'advisories', build: advisories },
  { key: 'score-gap', build: scoreGap },
  { key: 'growth', build: growth },
  { key: 'adoption', build: adoption },
]

/** A study is worth running if it has never run, or its headline has moved. */
export function isNewsworthy(sheet: FactSheet, last: StudyRecord | undefined): boolean {
  if (!last) return true
  if (last.headline === 0) return sheet.headline !== 0
  return Math.abs(sheet.headline - last.headline) / last.headline >= MIN_HEADLINE_CHANGE
}

/**
 * The next study in rotation that has data and something new to say, or null.
 * Null is a normal outcome: a month with no finding publishes nothing.
 */
export function pickStudy(
  counts: StudyCounts,
  asOf: string,
  history: Record<string, StudyRecord>,
  lastKey: string | null,
): FactSheet | null {
  const start = STUDIES.findIndex(s => s.key === lastKey) + 1
  for (let i = 0; i < STUDIES.length; i++) {
    const study = STUDIES[(start + i) % STUDIES.length]
    const sheet = study.build(counts, asOf)
    if (sheet && isNewsworthy(sheet, history[study.key])) return sheet
  }
  return null
}

/** The method box appended to every study post. Written in code, never by the model. */
export function renderMethod(sheet: FactSheet): string {
  return [
    `<Method asOf="${sheet.asOf}">`,
    '',
    sheet.method,
    '',
    ...sheet.limits.map(l => `- ${l}`),
    '',
    '</Method>',
  ].join('\n')
}
