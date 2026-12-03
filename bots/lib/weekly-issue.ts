/**
 * Selection logic for the weekly issue — everything that decides WHAT the
 * weekly post is about, kept pure so it is testable without Supabase and
 * without triggering generate-blog.ts's module-scope main().
 *
 * The old roundup handed the writer "the ten highest-scored servers added this
 * week". Score is computed from repo hygiene, so that list is dominated by
 * day-old repos with one tool and one star — in the week of 2026-12-03, 5,169
 * servers were added and exactly one had 50+ stars and more than one tool. A
 * post built on that list recommends things nobody would install.
 *
 * So the choice is made here, in code, on adoption signals, and the writer
 * (model or template) only ever sees servers that cleared the bar.
 */

// ---------- Pick of the week ----------

/** Floor a server must clear to be recommended. Deliberately not score alone. */
export const PICK_MIN_STARS = 100
export const PICK_MIN_TOOLS = 2
export const PICK_MIN_SCORE = 70
/** How many past picks are barred from being the lead again (~one quarter). */
export const PICK_MEMORY = 12
/** Lead pick plus runners-up handed to the writer. */
export const PICK_COUNT = 3

export interface PickCandidate {
  slug: string
  name?: string | null
  github_stars?: number | null
  tool_count?: number | null
  score_total?: number | null
  cve_count?: number | null
  github_url?: string | null
  /** Stars gained this week, from the `trending:<n>` tag. 0 when not trending. */
  starGain?: number
}

function n(value: unknown): number {
  const v = Number(value)
  return Number.isFinite(v) ? v : 0
}

/**
 * Would a reader plausibly install this? Needs a real repo, real adoption, more
 * than a single tool, a decent score and no recorded advisories.
 *
 * The tool floor is also what keeps mis-catalogued star counts out: a one-tool
 * entry carrying a six-figure star count led the old roundup five weeks running.
 */
export function isPickEligible(s: PickCandidate): boolean {
  return (
    Boolean(s.slug) &&
    Boolean(s.github_url) &&
    n(s.github_stars) >= PICK_MIN_STARS &&
    n(s.tool_count) >= PICK_MIN_TOOLS &&
    n(s.score_total) >= PICK_MIN_SCORE &&
    n(s.cve_count) === 0
  )
}

/**
 * Order the candidates for this week's issue. Servers gaining stars this week
 * come first (by gain), then recently added servers (by total stars). The lead
 * is never a slug in `recentPicks`; runners-up may be, since being mentioned
 * twice is fine and being the headline twice is not.
 *
 * Returns [] when nothing eligible is left to lead — the caller skips the issue
 * rather than recommending something that did not clear the bar.
 */
export function rankPicks<T extends PickCandidate>(
  trending: T[],
  recent: T[],
  recentPicks: string[],
): T[] {
  const seen = new Set<string>()
  const ordered: T[] = []
  const add = (list: T[]) => {
    for (const s of list) {
      if (!isPickEligible(s) || seen.has(s.slug)) continue
      seen.add(s.slug)
      ordered.push(s)
    }
  }
  add([...trending].sort((a, b) => n(b.starGain) - n(a.starGain)))
  add([...recent].sort((a, b) => n(b.github_stars) - n(a.github_stars)))

  const barred = new Set(recentPicks.slice(0, PICK_MEMORY))
  const leadIndex = ordered.findIndex(s => !barred.has(s.slug))
  if (leadIndex === -1) return []

  const lead = ordered[leadIndex]
  const rest = ordered.filter((_, i) => i !== leadIndex)
  return [lead, ...rest].slice(0, PICK_COUNT)
}

// ---------- What to patch ----------

/** How many affected servers the digest names. The rest are counted, not listed. */
export const PATCH_ITEM_COUNT = 5
const ADVISORIES_PER_ITEM = 3

export interface AdvisoryInput {
  id: string
  cve_id?: string | null
  severity?: string | null
  title?: string | null
  fixed_version?: string | null
  servers?:
    | { slug?: string | null; name?: string | null; github_stars?: number | null; is_archived?: boolean | null }
    | { slug?: string | null; name?: string | null; github_stars?: number | null; is_archived?: boolean | null }[]
    | null
}

/**
 * Stars a server needs before an advisory on it earns a standalone alert post.
 *
 * Alerts used to be chosen on severity alone, so most of them covered servers
 * with a handful of users: 15 of the 40 posts before 2026-12-03 were a full
 * article about one or two advisories on a single obscure server. Those
 * advisories still appear on the server's own page and in the weekly totals.
 */
export const ALERT_MIN_STARS = 100
/** Advisories one alert post covers at most. */
export const ALERT_MAX_ADVISORIES = 10

/**
 * Keep the advisories worth a standalone alert: on a live catalog server with
 * real adoption. Input order is preserved, so the caller's sort still decides
 * which ones lead.
 *
 * Deliberately does not cap. The caller drops advisories it has already
 * published and caps after that; capping here would let ten published rows
 * hide an eleventh that never gets a post.
 */
export function selectAlertAdvisories<T extends Pick<AdvisoryInput, 'servers'>>(rows: T[]): T[] {
  return rows.filter(row => {
    const server = Array.isArray(row.servers) ? row.servers[0] : row.servers
    return !!server?.slug && !server.is_archived && n(server.github_stars) >= ALERT_MIN_STARS
  })
}

export interface PatchItem {
  slug: string
  name: string | null
  github_stars: number
  critical: number
  high: number
  /** Advisories on this server that name a fixed version. */
  withFix: number
  advisories: Array<{ id: string; severity: string; title: string; fixed_version: string | null }>
}

export interface PatchDigest {
  totals: { advisories: number; servers: number; critical: number; high: number }
  items: PatchItem[]
}

/**
 * Collapse a week of advisory rows into a short, adoption-ranked digest.
 *
 * A typical week is ~200 critical/high rows over ~100 servers, most of them
 * dependency CVEs repeated across servers with no users. Listing them by
 * severity buries the ones a reader could actually be running, so affected
 * servers are ordered by GitHub stars first, then by critical count.
 *
 * Archived servers are dropped: their advisory rows persist in the table but
 * they are not in the catalog a reader browses.
 */
export function buildPatchDigest(rows: AdvisoryInput[]): PatchDigest {
  const bySlug = new Map<string, PatchItem>()
  const totals = { advisories: 0, servers: 0, critical: 0, high: 0 }

  for (const row of rows) {
    const server = Array.isArray(row.servers) ? row.servers[0] : row.servers
    if (!server?.slug || server.is_archived) continue
    const severity = String(row.severity || '').toLowerCase()
    if (severity !== 'critical' && severity !== 'high') continue

    let item = bySlug.get(server.slug)
    if (!item) {
      item = {
        slug: server.slug,
        name: server.name ?? null,
        github_stars: n(server.github_stars),
        critical: 0,
        high: 0,
        withFix: 0,
        advisories: [],
      }
      bySlug.set(server.slug, item)
    }

    totals.advisories++
    totals[severity]++
    item[severity]++
    const fixed = row.fixed_version?.trim() || null
    if (fixed) item.withFix++
    item.advisories.push({
      id: row.cve_id || row.id,
      severity,
      title: row.title || '',
      fixed_version: fixed,
    })
  }

  totals.servers = bySlug.size

  const items = [...bySlug.values()]
    .sort((a, b) => b.github_stars - a.github_stars || b.critical - a.critical || b.high - a.high)
    .slice(0, PATCH_ITEM_COUNT)
    .map(item => ({
      ...item,
      // Critical first, so the three kept are the three that matter.
      advisories: [...item.advisories]
        .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'))
        .slice(0, ADVISORIES_PER_ITEM),
    }))

  return { totals, items }
}

// ---------- One finding from the catalog ----------

export interface CatalogCounts {
  total: number
  newThisWeek: number
  /** Added this week and scoring 80+ out of 100. */
  newScore80: number
  /** Added this week and carrying 50+ GitHub stars. */
  newStars50: number
  /** Active servers with at least one tool listed in the catalog. */
  withTools: number
  /** Active servers with no linked GitHub repository. */
  noRepo: number
}

export interface Finding {
  key: string
  /** The single number the finding turns on, already formatted. */
  value: string
  label: string
  /** The claim, stated exactly as the data supports it. */
  statement: string
}

function fmt(value: number): string {
  return value.toLocaleString('en-US')
}

/** Whole-number percentage; "under 1" instead of a misleading 0. */
function pct(part: number, whole: number): string {
  if (whole <= 0) return '0'
  const p = (part / whole) * 100
  if (p > 0 && p < 1) return 'under 1'
  return String(Math.round(p))
}

/**
 * Every finding is arithmetic on counts we hold, phrased once, here. The writer
 * is told to use `statement` as given: percentages are computed in code so a
 * model never does the division, and each claim says exactly what was counted.
 */
const FINDINGS: Array<{ key: string; build: (c: CatalogCounts) => Finding | null }> = [
  {
    key: 'new-signal',
    build: c =>
      c.newThisWeek > 0
        ? {
            key: 'new-signal',
            value: fmt(c.newStars50),
            label: `of ${fmt(c.newThisWeek)} new servers have 50+ stars`,
            statement: `${fmt(c.newThisWeek)} servers were added to the catalog in the last 7 days. ${fmt(c.newScore80)} of them score 80 or higher out of 100, and ${fmt(c.newStars50)} have 50 or more GitHub stars.`,
          }
        : null,
  },
  {
    key: 'tools-listed',
    build: c =>
      c.total > 0
        ? {
            key: 'tools-listed',
            value: `${pct(c.withTools, c.total)}%`,
            label: 'of active servers have a tool listed',
            statement: `${fmt(c.withTools)} of the ${fmt(c.total)} active servers in the catalog (${pct(c.withTools, c.total)}%) have at least one tool listed on their MCPpedia page.`,
          }
        : null,
  },
  {
    key: 'no-repo',
    build: c =>
      c.total > 0
        ? {
            key: 'no-repo',
            value: `${pct(c.noRepo, c.total)}%`,
            label: 'of active servers link no GitHub repo',
            statement: `${fmt(c.noRepo)} of the ${fmt(c.total)} active servers in the catalog (${pct(c.noRepo, c.total)}%) have no linked GitHub repository.`,
          }
        : null,
  },
]

/** The finding after `lastKey` in rotation, skipping any the counts cannot support. */
export function pickFinding(counts: CatalogCounts, lastKey: string | null): Finding | null {
  const start = FINDINGS.findIndex(f => f.key === lastKey) + 1
  for (let i = 0; i < FINDINGS.length; i++) {
    const finding = FINDINGS[(start + i) % FINDINGS.length].build(counts)
    if (finding) return finding
  }
  return null
}

// ---------- Trimming the pick for the writer ----------

const TOOL_LIMIT = 12
const TOOL_DESCRIPTION_LIMIT = 220

/**
 * Tool rows as the writer sees them: name plus a clamped description, capped.
 * Full tool arrays carry input schemas and can run to tens of kilobytes; none
 * of that belongs in a prompt.
 */
export function summarizeTools(tools: unknown): Array<{ name: string; description: string }> {
  if (!Array.isArray(tools)) return []
  return tools
    .filter((t): t is { name: unknown; description?: unknown } => Boolean(t) && typeof t === 'object' && 'name' in t)
    .slice(0, TOOL_LIMIT)
    .map(t => ({
      name: String(t.name),
      description: String(t.description ?? '').replace(/\s+/g, ' ').trim().slice(0, TOOL_DESCRIPTION_LIMIT),
    }))
}

// ---------- Splitting a response into body + metadata ----------

const JSON_FENCE = /```json\s*\n?(\{[\s\S]*?\})\s*\n?```/g

/**
 * Split a writer's response into the article body and its trailing metadata.
 *
 * The metadata is the LAST ```json block. The weekly issue carries an install
 * config in a ```json block of its own, and taking the first block — as this
 * used to — would have parsed the install config as the post's title and cut
 * it out of the article.
 */
export function splitTrailingMeta(response: string): { body: string; meta: Record<string, unknown> | null } {
  const matches = [...response.matchAll(JSON_FENCE)]
  const last = matches[matches.length - 1]
  if (!last || last.index === undefined) return { body: response.trim(), meta: null }

  const body = (response.slice(0, last.index) + response.slice(last.index + last[0].length)).trim()
  try {
    const parsed: unknown = JSON.parse(last[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const meta = parsed as Record<string, unknown>
      // A writer that forgot the metadata block leaves the install config as
      // the last ```json fence. That is article content, not metadata: keep it.
      if (!('title' in meta) && !('description' in meta) && !('hook' in meta)) {
        return { body: response.trim(), meta: null }
      }
      return { body, meta }
    }
  } catch {
    /* fall through: unparseable trailing block is dropped, caller uses defaults */
  }
  return { body, meta: null }
}
