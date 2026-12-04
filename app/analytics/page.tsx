import { createPublicClient } from '@/lib/supabase/public'
import { createAdminClient } from '@/lib/supabase/admin'
import { withRetry, withDeadline } from '@/lib/retry'
import { CATEGORY_LABELS, HEALTH_STATUSES, CLIENT_LABELS } from '@/lib/constants'
import type { Category, CompatibleClient } from '@/lib/constants'
import type { Metadata } from 'next'
import Link from 'next/link'
import MayaChart from '@/components/charts/MayaChart'
import type { ChartSpec } from 'mayacharts'

export const revalidate = 86400 // 24 hours

/**
 * Wall-clock budget for the 12-month additions histogram (see its fetch below).
 *
 * Next allows 60s per static-export attempt for the whole route, so this has to
 * leave room for the snapshot and usage queries running beside it plus rendering.
 * The batch measures 7-13s against prod; 20s proved too tight — the first build
 * after this guard landed degraded the chart, because during a build three export
 * workers contend over the same Postgres while generating ~2k pages. 30s keeps
 * the chart through that contention and still fails the route budget by a wide
 * margin only if the database is genuinely sick.
 */
const MONTHLY_ADDITIONS_BUDGET_MS = 30_000

export const metadata: Metadata = {
  title: 'MCP Ecosystem Analytics',
  description: 'Stats on the MCP server ecosystem - scores, categories, health, security, and more. Updated daily.',
}

type Counts = Record<string, number>

/**
 * One row of `daily_metrics` — the nightly ecosystem snapshot written by
 * bots/snapshot-metrics.ts (5:30 UTC, after compute-scores). Every aggregate
 * this page shows is read from here.
 */
type Snapshot = {
  snapshot_date: string
  total_servers: number
  avg_score_total: number
  avg_score_security: number
  avg_score_maintenance: number
  avg_score_documentation: number
  avg_score_compatibility: number
  avg_score_efficiency: number
  total_github_stars: number
  total_npm_weekly_downloads: number
  total_tools: number
  servers_with_cves: number
  servers_with_auth: number
  open_cves: number
  score_buckets: { label: string; count: number }[] | null
  categories: Counts | null
  health_status: Counts | null
  author_type: Counts | null
  api_pricing: Counts | null
  transport: Counts | null
  compatible_clients: Counts | null
  token_efficiency_grades: Counts | null
}

const SNAPSHOT_FIELDS = [
  'snapshot_date',
  'total_servers',
  'avg_score_total',
  'avg_score_security',
  'avg_score_maintenance',
  'avg_score_documentation',
  'avg_score_compatibility',
  'avg_score_efficiency',
  'total_github_stars',
  'total_npm_weekly_downloads',
  'total_tools',
  'servers_with_cves',
  'servers_with_auth',
  'open_cves',
  'score_buckets',
  'categories',
  'health_status',
  'author_type',
  'api_pricing',
  'transport',
  'compatible_clients',
  'token_efficiency_grades',
].join(', ')

const asCounts = (v: Counts | null | undefined): Counts => v ?? {}

const EMPTY_BUCKETS = Array.from({ length: 10 }, (_, i) => ({
  label: `${i * 10}-${i === 9 ? 100 : i * 10 + 9}`,
  count: 0,
}))

/** "2026-07-24" → "Jul 24, 2026". Dates are stored as plain UTC dates. */
function formatSnapshotDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return isoDate
  return d.toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  })
}

function pct(n: number, total: number) {
  return total === 0 ? 0 : Math.round((n / total) * 100)
}

function StatBox({ label, value, sub, delta, prevValue }: {
  label: string
  value: string | number
  sub?: string
  delta?: number
  prevValue?: number
}) {
  const deltaPct = delta !== undefined && prevValue !== undefined && prevValue !== 0
    ? (delta / prevValue) * 100
    : undefined
  const showDelta = delta !== undefined && delta !== 0
  return (
    <div className="border border-border rounded-lg p-4 bg-bg hover:shadow-sm transition-shadow">
      <p className="text-xs text-text-muted mb-1">{label}</p>
      <p className="text-2xl font-semibold text-text-primary tabular-nums">{value}</p>
      {showDelta && (
        <p className={`text-xs mt-1 font-medium ${delta > 0 ? 'text-green' : 'text-red'} flex items-center gap-1`}>
          <span>{delta > 0 ? '▲' : '▼'}</span>
          <span>{Math.abs(delta).toLocaleString()}</span>
          {deltaPct !== undefined && Math.abs(deltaPct) >= 0.05 && (
            <span className="opacity-70">({deltaPct > 0 ? '+' : ''}{deltaPct.toFixed(1)}%)</span>
          )}
          <span className="text-text-muted font-normal">vs 7d ago</span>
        </p>
      )}
      {sub && <p className="text-xs text-text-muted mt-1">{sub}</p>}
    </div>
  )
}

// A one-level sunburst draws as a donut with the total in the middle.
function donut(title: string, entries: Array<{ label: string; value: number; color: string }>, subtitle?: string): ChartSpec {
  return {
    type: 'sunburst',
    path: ['label'],
    y: 'value',
    title,
    subtitle,
    colors: Object.fromEntries(entries.map(e => [e.label, e.color])),
    data: entries.filter(e => e.value > 0),
  }
}

const card = 'border border-border rounded-lg p-5 bg-bg'

export default async function AnalyticsPage() {
  // Use the service-role client, NOT the anon `createPublicClient()`: the
  // anon/authenticated roles carry a short per-statement timeout (see
  // 20260718120000_home_stats_refresh_timeout.sql) and the concurrent
  // build-time prerender workers were tripping it. service_role has no
  // statement timeout. It's the plain supabase-js client (no next/headers
  // cookies), so the page stays statically generated / ISR-cacheable for SEO,
  // exactly like createPublicClient(). Server component only — the service key
  // never reaches the client. Falls back to the anon client when the service
  // key is absent (local dev without secrets → mock client → empty render).
  const supabase = process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createAdminClient('analytics')
    : createPublicClient()

  // Every ecosystem aggregate below is read from the nightly `daily_metrics`
  // snapshot (bots/snapshot-metrics.ts). This page used to recompute all of
  // them live by walking the ENTIRE servers table — ~40 sequential 1000-row
  // keyset pages — which pushed /analytics past Next's 60s per-route build
  // budget and made production deploys depend on build retries (S50). The
  // snapshot computes the same aggregates the same way over the same
  // `is_archived = false` row set, so no number changes meaning; only its
  // as-of time moves from "build time" to "last nightly snapshot", which the
  // header now states explicitly.
  const now = new Date()

  const [historyRows, mcpUsage, months] = await Promise.all([
    // Last 90 snapshots. Order descending + limit takes the 90 MOST RECENT
    // rows (ascending+limit would return the oldest 90); reversed below to
    // ascending for left-to-right chart rendering and deltas.
    withRetry(async () => {
      const { data, error } = await supabase
        .from('daily_metrics')
        .select(SNAPSHOT_FIELDS)
        .order('snapshot_date', { ascending: false })
        .limit(90)
      if (error) throw new Error(`analytics: daily_metrics fetch failed: ${error.message}`)
      return ((data || []) as unknown as Snapshot[]).slice().reverse()
    }).catch((): Snapshot[] => []),

    // MCP API usage (last 90 days).
    //
    // The window is pinned with an explicit `usage_date >= today-89` floor and
    // the rows are taken NEWEST-first. Both matter: this query used to be
    // `.order('usage_date', { ascending: true }).limit(600)`, which takes the
    // OLDEST 600 rows in the table, not the most recent ones. Once the table
    // grew past 600 rows the section froze permanently on its first ~134 days
    // — the chart ended 2026-08-23 while the page header said "Refreshed
    // daily", the "Today" box read 0 because no row carried today's date, and
    // "All Time" silently meant "the first 600 rows we ever wrote".
    // The limit stays only as a runaway guard: 8 KNOWN_ACTIONS
    // (app/api/mcp/route.ts) x 90 days = 720 rows max, and anything above
    // 1000 would be illusory anyway because PostgREST `max_rows = 1000`
    // (supabase/config.toml) clamps every response. `reverse()` restores the
    // ascending order the chart renders left-to-right in.
    withRetry(async () => {
      const floor = new Date(now)
      floor.setUTCDate(floor.getUTCDate() - 89)
      const { data, error } = await supabase
        .from('mcp_api_usage')
        .select('usage_date, action, count')
        .gte('usage_date', floor.toISOString().slice(0, 10))
        .order('usage_date', { ascending: false })
        .limit(1000)
      if (error) throw new Error(`analytics: mcp_api_usage fetch failed: ${error.message}`)
      return ((data || []) as Array<{ usage_date: string; action: string; count: number }>).reverse()
    }).catch((): Array<{ usage_date: string; action: string; count: number }> => []),

    // The 12-month "servers added" histogram is the ONE aggregate
    // daily_metrics cannot supply: it stores only `servers_added_today`, and
    // its history starts 2026-04-08 (20260408000000_daily_metrics.sql) — well
    // short of 12 months. Rather than re-walk every row for `created_at`, ask
    // Postgres for 12 head-only exact counts in parallel: each is a range seek
    // on `servers_created_idx` (20260402000000_initial_schema.sql:87) and
    // transfers no rows at all.
    //
    // Bounded by a deadline because those counts are only cheap when Postgres
    // has the pages cached: measured against prod they run ~4.5s warm but ~80s
    // COLD, and `servers` is 60k+ rows. A cold build therefore blew Next's 60s
    // per-route export budget and failed the deploy — S50 again, via a slow
    // success rather than a throw, which is why the `.catch` below did not save
    // it. The deadline wraps `withRetry` so retries cannot multiply the budget,
    // and the batch degrades to the same explicit notice a query error gets.
    withDeadline(
      withRetry(async () => {
        const windows = Array.from({ length: 12 }, (_, i) => {
          const from = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1)
          const to = new Date(now.getFullYear(), now.getMonth() - (10 - i), 1)
          return { from, to, label: from.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) }
        })
        const results = await Promise.all(windows.map(w =>
          supabase
            .from('servers')
            .select('id', { count: 'exact', head: true })
            .eq('is_archived', false)
            .gte('created_at', w.from.toISOString())
            .lt('created_at', w.to.toISOString())
        ))
        // A month whose count errored would render as a zero bar — "no servers
        // were added that month", a wrong fact rather than a missing one. Fail
        // the batch so the whole chart degrades to an explicit notice instead.
        const failed = results.find(r => r.error)
        if (failed) throw new Error(`analytics: monthly additions count failed: ${failed.error!.message}`)
        return windows.map((w, i) => ({ label: w.label, count: results[i].count ?? 0 }))
      }, { retries: 1 }),
      MONTHLY_ADDITIONS_BUDGET_MS,
      'analytics: monthly additions count',
    ).catch((): { label: string; count: number }[] | null => null),
  ])

  // Pick the newest snapshot we are willing to render. Two failure modes are
  // deliberately treated differently:
  //   - transient FETCH failure (query errored after retries, or last night's
  //     bot run never wrote a row): fall back to the newest row we DO have and
  //     say "as of <date>" in the header. Degrade, don't throw — throwing here
  //     fails the production build, which is exactly what S50 was about.
  //   - genuine DATA truncation (a snapshot whose total_servers collapsed by
  //     >50% versus the readings right before it — e.g. the bot ran against a
  //     partial table): refuse that row, same as the old >50% guard did, and
  //     keep walking back. We never render numbers we believe to be wrong.
  let latestSnapshot: Snapshot | null = null
  for (let i = historyRows.length - 1; i >= 0; i--) {
    const priorBest = historyRows
      .slice(Math.max(0, i - 7), i)
      .reduce((m, r) => Math.max(m, r.total_servers || 0), 0)
    if (priorBest > 100 && (historyRows[i].total_servers || 0) < priorBest * 0.5) continue
    latestSnapshot = historyRows[i]
    break
  }

  const total = latestSnapshot?.total_servers ?? 0

  if (!latestSnapshot || total === 0) {
    return (
      <div className="max-w-[1200px] mx-auto px-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-text-primary mb-2">Analytics</h1>
        <p className="text-text-muted">No server data available yet.</p>
      </div>
    )
  }

  // Find the row from ~7 days ago for delta calculations
  const targetDate = new Date()
  targetDate.setDate(targetDate.getDate() - 7)
  const targetStr = targetDate.toISOString().slice(0, 10)
  const prev = historyRows.length > 0
    ? historyRows.reduce((closest, row) =>
        Math.abs(new Date(row.snapshot_date).getTime() - targetDate.getTime()) <
        Math.abs(new Date(closest.snapshot_date).getTime() - targetDate.getTime())
          ? row : closest
      )
    : null
  // Only use prev if it's actually from a different day (not today's row)
  const hasPrev = prev && prev.snapshot_date <= targetStr

  // --- Read aggregates off the snapshot ---

  const avgScore = latestSnapshot.avg_score_total || 0
  const avgSecurity = latestSnapshot.avg_score_security || 0
  const avgMaintenance = latestSnapshot.avg_score_maintenance || 0
  const avgDocs = latestSnapshot.avg_score_documentation || 0
  const avgCompat = latestSnapshot.avg_score_compatibility || 0
  const avgEfficiency = latestSnapshot.avg_score_efficiency || 0

  // Score distribution (buckets of 10)
  const rawBuckets = latestSnapshot.score_buckets ?? []
  const scoreBuckets = rawBuckets.length > 0 ? rawBuckets : EMPTY_BUCKETS

  // Categories
  const catEntries = Object.entries(asCounts(latestSnapshot.categories)).sort((a, b) => b[1] - a[1])

  // Health status
  const healthCounts = asCounts(latestSnapshot.health_status)

  const healthColors: Record<string, string> = {
    active: 'var(--green)',
    maintained: 'color-mix(in srgb, var(--green) 60%, transparent)',
    stale: 'var(--yellow)',
    abandoned: 'color-mix(in srgb, var(--red) 60%, transparent)',
    archived: 'var(--red)',
    unknown: 'color-mix(in srgb, var(--text-muted) 30%, transparent)',
  }
  const healthLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  const healthEntries = HEALTH_STATUSES
    .filter(s => (healthCounts[s] || 0) > 0)
    .map(s => ({ label: healthLabel(s), value: healthCounts[s], color: healthColors[s] || 'var(--accent)' }))

  // Author type
  const authorCounts = { official: 0, community: 0, unknown: 0, ...asCounts(latestSnapshot.author_type) }
  const authorEntries = [
    { label: 'Official', value: authorCounts.official, color: 'var(--accent)' },
    { label: 'Community', value: authorCounts.community, color: 'var(--cat-maintenance)' },
    { label: 'Unknown', value: authorCounts.unknown, color: 'color-mix(in srgb, var(--text-muted) 30%, transparent)' },
  ].filter(e => e.value > 0)

  // API pricing
  const pricingCounts = { free: 0, freemium: 0, paid: 0, unknown: 0, ...asCounts(latestSnapshot.api_pricing) }
  const pricingEntries = [
    { label: 'Free', value: pricingCounts.free, color: 'var(--green)' },
    { label: 'Freemium', value: pricingCounts.freemium, color: 'var(--accent)' },
    { label: 'Paid', value: pricingCounts.paid, color: 'var(--yellow)' },
    { label: 'Unknown', value: pricingCounts.unknown, color: 'color-mix(in srgb, var(--text-muted) 30%, transparent)' },
  ].filter(e => e.value > 0)

  // Transport
  const transportCounts = asCounts(latestSnapshot.transport)
  const transportPalette = ['var(--accent)', 'var(--cat-maintenance)', 'var(--cat-efficiency)', 'var(--cat-documentation)', 'var(--yellow)']
  const transportEntries = Object.entries(transportCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([t, count], i) => ({
      label: t.toUpperCase(),
      value: count,
      color: transportPalette[i % transportPalette.length],
    }))

  // Compatible clients
  const clientEntries = Object.entries(asCounts(latestSnapshot.compatible_clients)).sort((a, b) => b[1] - a[1])

  // Token efficiency grades
  const gradeCounts = { A: 0, B: 0, C: 0, D: 0, F: 0, unknown: 0, ...asCounts(latestSnapshot.token_efficiency_grades) }
  const gradeColors: Record<string, string> = {
    A: 'var(--green)',
    B: 'color-mix(in srgb, var(--green) 60%, transparent)',
    C: 'var(--yellow)',
    D: 'color-mix(in srgb, var(--red) 60%, transparent)',
    F: 'var(--red)',
    unknown: 'color-mix(in srgb, var(--text-muted) 30%, transparent)',
  }
  const gradeEntries = (['A', 'B', 'C', 'D', 'F', 'unknown'] as const)
    .filter(g => gradeCounts[g] > 0)
    .map(g => ({
      label: g === 'unknown' ? 'Unknown' : `Grade ${g}`,
      value: gradeCounts[g],
      color: gradeColors[g],
    }))

  // Security stats
  const withCVEs = latestSnapshot.servers_with_cves ?? 0
  const withAuth = latestSnapshot.servers_with_auth ?? 0
  // MEANING CHANGE: this used to be SUM(servers.cve_count) — the per-server CVE
  // counter the scoring engine writes. It is now `daily_metrics.open_cves`, a
  // direct count of `security_advisories` rows with status = 'open'. That is
  // the same number the "Open CVEs" trend card on this page already plots, so
  // the two now agree instead of contradicting each other by construction.
  const openCVEs = latestSnapshot.open_cves ?? 0

  // Stars & downloads
  const totalStars = latestSnapshot.total_github_stars ?? 0
  const totalDownloads = latestSnapshot.total_npm_weekly_downloads ?? 0
  const totalTools = latestSnapshot.total_tools ?? 0

  // Score breakdown — uses category-specific palette colors from globals.css
  const scoreCategories = [
    { label: 'Security', value: avgSecurity, max: 30, color: 'var(--cat-security)' },
    { label: 'Maintenance', value: avgMaintenance, max: 25, color: 'var(--cat-maintenance)' },
    { label: 'Efficiency', value: avgEfficiency, max: 20, color: 'var(--cat-efficiency)' },
    { label: 'Documentation', value: avgDocs, max: 15, color: 'var(--cat-documentation)' },
    { label: 'Compatibility', value: avgCompat, max: 10, color: 'var(--cat-compatibility)' },
  ]

  return (
    <div className="max-w-[1200px] mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-text-primary mb-1">MCP Ecosystem Analytics</h1>
        <p className="text-text-muted text-sm">
          Ecosystem stats across {total.toLocaleString()} servers, as of{' '}
          {formatSnapshotDate(latestSnapshot.snapshot_date)}. Refreshed daily.
        </p>
      </div>

      {/* Top-level stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-10">
        <StatBox
          label="Total Servers"
          value={total.toLocaleString()}
          delta={hasPrev ? total - prev!.total_servers : undefined}
          prevValue={hasPrev ? prev!.total_servers : undefined}
        />
        <StatBox
          label="Avg MCPpedia Score"
          value={`${avgScore}/100`}
          delta={hasPrev ? avgScore - prev!.avg_score_total : undefined}
          prevValue={hasPrev ? prev!.avg_score_total : undefined}
        />
        <StatBox
          label="Total GitHub Stars"
          value={totalStars.toLocaleString()}
          delta={hasPrev ? totalStars - prev!.total_github_stars : undefined}
          prevValue={hasPrev ? prev!.total_github_stars : undefined}
        />
        <StatBox
          label="Weekly npm Downloads"
          value={totalDownloads.toLocaleString()}
          delta={hasPrev ? totalDownloads - prev!.total_npm_weekly_downloads : undefined}
          prevValue={hasPrev ? prev!.total_npm_weekly_downloads : undefined}
        />
        <StatBox
          label="Total Tools Exposed"
          value={totalTools.toLocaleString()}
          delta={hasPrev ? totalTools - prev!.total_tools : undefined}
          prevValue={hasPrev ? prev!.total_tools : undefined}
        />
        <StatBox
          label="Servers with CVEs"
          value={withCVEs.toLocaleString()}
          sub={`${openCVEs.toLocaleString()} open CVEs`}
          delta={hasPrev ? withCVEs - prev!.servers_with_cves : undefined}
          prevValue={hasPrev ? prev!.servers_with_cves : undefined}
        />
        <StatBox label="With Authentication" value={`${pct(withAuth, total)}%`} sub={`${withAuth.toLocaleString()} of ${total.toLocaleString()}`} />
        <StatBox label="Official Servers" value={authorCounts.official.toLocaleString()} sub={`${pct(authorCounts.official, total)}% of total`} />
      </div>

      {/* Trend sparklines */}
      {historyRows.length >= 7 && (
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-text-primary mb-4">Trends ({historyRows.length} days)</h2>
          <MayaChart
            height={150}
            spec={{
              type: 'kpi',
              x: 'snapshot_date',
              y: ['total_servers', 'avg_score_total', 'total_github_stars', 'open_cves'],
              titles: { total_servers: 'Total Servers', avg_score_total: 'Avg Score', total_github_stars: 'GitHub Stars', open_cves: 'Open CVEs' },
              format: { total_github_stars: 'compact', snapshot_date: 'date' },
              data: historyRows.map(h => ({
                snapshot_date: h.snapshot_date,
                total_servers: h.total_servers,
                avg_score_total: h.avg_score_total,
                total_github_stars: h.total_github_stars,
                open_cves: h.open_cves,
              })),
            }}
          />
        </section>
      )}

      {/* Average scores breakdown */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-text-primary mb-4">Average Score Breakdown</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {scoreCategories.map(s => (
            <div key={s.label} className="border border-border rounded-lg p-4 bg-bg">
              <p className="text-xs text-text-muted mb-2">{s.label}</p>
              <p className="text-xl font-semibold text-text-primary tabular-nums">
                {s.value}
                <span className="text-sm text-text-muted font-normal">/{s.max}</span>
              </p>
              <div className="mt-2 h-2 bg-bg-secondary rounded overflow-hidden">
                <div
                  className="h-full rounded transition-[width] duration-500"
                  style={{ width: `${Math.round((s.value / s.max) * 100)}%`, background: s.color }}
                />
              </div>
              <p className="text-[11px] text-text-muted mt-1.5 tabular-nums">
                {Math.round((s.value / s.max) * 100)}% of max
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-10">
        {/* Score distribution */}
        <section className={card}>
          <MayaChart
            spec={{
              type: 'bar',
              x: 'label',
              y: 'count',
              labels: true,
              title: 'Score Distribution',
              subtitle: 'Servers per 10-point bucket',
              titles: { label: 'Score', count: 'Servers' },
              data: scoreBuckets,
            }}
          />
        </section>

        {/* Growth over time */}
        <section className={card}>
          {months
            ? (
              <MayaChart
                spec={{
                  type: 'bar',
                  x: 'label',
                  y: 'count',
                  labels: true,
                  format: 'compact',
                  title: 'Servers Added (Last 12 Months)',
                  subtitle: 'New servers indexed by month',
                  titles: { label: 'Month', count: 'Servers' },
                  data: months,
                }}
              />
            )
            : <p className="text-sm text-text-muted py-8 text-center">Monthly breakdown temporarily unavailable.</p>}
        </section>
      </div>

      {/* Categories — full-width with 2-col layout to halve scroll length */}
      <section className={`mb-10 ${card}`}>
        <MayaChart
          height={catEntries.length * 26 + 70}
          spec={{
            type: 'bar',
            horizontal: true,
            x: 'category',
            y: 'servers',
            labels: true,
            title: 'By Category',
            subtitle: `${catEntries.length} categories · servers can belong to multiple`,
            data: catEntries.map(([cat, servers]) => ({ category: CATEGORY_LABELS[cat as Category] || cat, servers })),
          }}
        />
      </section>

      {/* Compositional breakdowns — donut + legend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-10">
        <section className={card}>
          <MayaChart height={300} spec={donut('Health Status', healthEntries, 'Active = commit in last 30 days. Stale = no commit in 90+ days.')} />
        </section>
        <section className={card}>
          <MayaChart height={300} spec={donut('Transport Protocols', transportEntries, 'Servers may declare more than one transport.')} />
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-10">
        <section className={card}>
          <MayaChart height={300} spec={donut('Token Efficiency Grades', gradeEntries, 'Grade A = under 500 tokens per call.')} />
          <p className="text-xs text-text-muted mt-2">
            <Link href="/methodology" className="text-accent hover:text-accent-hover">See methodology</Link>
          </p>
        </section>
        <section className={card}>
          <MayaChart
            height={300}
            spec={{
              type: 'bar',
              horizontal: true,
              x: 'client',
              y: 'servers',
              labels: true,
              title: 'Client Compatibility',
              data: clientEntries.map(([c, servers]) => ({ client: CLIENT_LABELS[c as CompatibleClient] || c, servers })),
            }}
          />
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-10">
        <section className={card}>
          <MayaChart height={300} spec={donut('Author Type', authorEntries)} />
        </section>
        <section className={card}>
          <MayaChart height={300} spec={donut('API Pricing', pricingEntries)} />
        </section>
      </div>

      {/* MCP Server API Usage */}
      {mcpUsage.length > 0 && (
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-text-primary mb-4">MCP Server API Usage</h2>
          {(() => {
            const todayStr = new Date().toISOString().slice(0, 10)
            const todayRows = mcpUsage.filter(r => r.usage_date === todayStr)
            const todayTotal = todayRows.reduce((s, r) => s + r.count, 0)
            // Scoped to the fetched 90-day window, not all history — the label
            // below says so rather than claiming an all-time total.
            const windowTotal = mcpUsage.reduce((s, r) => s + r.count, 0)
            const actionTotals: Record<string, number> = {}
            for (const r of mcpUsage) actionTotals[r.action] = (actionTotals[r.action] || 0) + r.count
            const topActions = Object.entries(actionTotals).sort((a, b) => b[1] - a[1])
            const dailyTotals: Record<string, number> = {}
            for (const r of mcpUsage) dailyTotals[r.usage_date] = (dailyTotals[r.usage_date] || 0) + r.count
            // The table holds a stray row dated 2099-01-01. A future date cannot
            // be real usage, and on a time axis it squashes every real day.
            const days = Object.entries(dailyTotals)
              .filter(([date]) => date <= todayStr)
              .sort((a, b) => a[0].localeCompare(b[0]))
            return (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
                  <StatBox label="Today" value={todayTotal.toLocaleString()} />
                  <StatBox label="Last 90 days" value={windowTotal.toLocaleString()} />
                  {topActions.slice(0, 4).map(([action, count]) => (
                    <StatBox key={action} label={action} value={count.toLocaleString()} />
                  ))}
                </div>
                {days.length >= 2 && (() => {
                  const last = days[days.length - 1]
                  const peak = days.reduce((a, b) => (b[1] > a[1] ? b : a))
                  const recent = days.slice(-Math.min(7, days.length))
                  const avg = Math.round(recent.reduce((s, d) => s + d[1], 0) / recent.length)
                  return (
                    <div className="border border-border rounded-lg p-5 bg-bg">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3 mb-4">
                        <div>
                          <h3 className="text-sm font-semibold text-text-primary">Daily API calls</h3>
                          <p className="text-xs text-text-muted mt-0.5 tabular-nums">
                            {days[0][0]} → {days[days.length - 1][0]} · {days.length} days
                          </p>
                        </div>
                        <div className="flex gap-6">
                          <div>
                            <p className="text-[11px] text-text-muted uppercase tracking-wide">Today</p>
                            <p className="text-base font-semibold text-text-primary tabular-nums">{last[1].toLocaleString()}</p>
                          </div>
                          <div>
                            <p className="text-[11px] text-text-muted uppercase tracking-wide">{recent.length}-day avg</p>
                            <p className="text-base font-semibold text-text-primary tabular-nums">{avg.toLocaleString()}</p>
                          </div>
                          <div>
                            <p className="text-[11px] text-text-muted uppercase tracking-wide">Peak</p>
                            <p className="text-base font-semibold text-text-primary tabular-nums">{peak[1].toLocaleString()}</p>
                            <p className="text-[10px] text-text-muted tabular-nums">{peak[0]}</p>
                          </div>
                        </div>
                      </div>
                      <MayaChart
                        spec={{
                          type: 'bar',
                          x: 'date',
                          y: 'calls',
                          format: { calls: 'compact' },
                          annotate: ['max'],
                          data: days.map(([date, calls]) => ({ date, calls })),
                        }}
                      />
                    </div>
                  )
                })()}
              </>
            )
          })()}
        </section>
      )}

      {/* Footer note */}
      <div className="border-t border-border pt-6 text-sm text-text-muted">
        <p>
          Data sourced from the <Link href="/methodology" className="text-accent hover:text-accent-hover">MCPpedia scoring engine</Link>,
          GitHub API, npm registry, and the official MCP registry.
          Ecosystem aggregates come from the nightly snapshot scheduled for 8:30 UTC
          (see <code>.github/workflows/snapshot-metrics.yml</code>); the latest one is
          from {formatSnapshotDate(latestSnapshot.snapshot_date)}.
        </p>
      </div>
    </div>
  )
}
