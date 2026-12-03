import { createPublicClient } from '@/lib/supabase/public'
import { unstable_cache } from 'next/cache'
import { withDeadline, withRetry } from '@/lib/retry'
import { liveDataOrNull } from '@/lib/degrade'
import LiveDataUnavailable from '@/components/LiveDataUnavailable'
import Link from 'next/link'
import type { Metadata } from 'next'
import { SITE_URL } from '@/lib/constants'
import { Icon } from '@/components/ui/icons'
import { countBySeverity, countOpenAdvisories } from '@/lib/home-tiles'

// Skip prerender at build time — the home_stats RPC times out during
// `next build` (Postgres 57014). Caching happens at the data layer below
// via unstable_cache, so each request still serves a fast, cached snapshot.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Security Advisories',
  description: 'Latest security vulnerabilities found in MCP servers. CVE tracking powered by OSV.dev. Updated daily.',
  alternates: { canonical: `${SITE_URL}/security` },
}

interface AdvisoryWithServer {
  id: string
  server_id: string
  cve_id: string | null
  severity: string
  cvss_score: number | null
  title: string
  description: string | null
  affected_versions: string | null
  fixed_version: string | null
  source_url: string | null
  status: string
  published_at: string | null
  created_at: string
  server: { name: string; slug: string } | null
}

const SEVERITY_COLOR: Record<string, string> = {
  critical: 'bg-red text-white',
  high: 'bg-red/80 text-white',
  medium: 'bg-yellow/90 text-white',
  low: 'bg-bg-tertiary text-text-muted',
  info: 'bg-bg-tertiary text-text-muted',
}

const SEVERITY_BORDER: Record<string, string> = {
  critical: 'border-l-red',
  high: 'border-l-red/60',
  medium: 'border-l-yellow',
  low: 'border-l-border',
  info: 'border-l-border',
}

function timeAgo(date: string): string {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86400000)
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days}d ago`
  if (days < 365) return `${Math.floor(days / 30)}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

interface HomeStats {
  total_servers: number
  with_cves: number
  open_cves: number
  fixed_cves: number
  cves_critical_open: number
  cves_high_open: number
  cves_medium_open: number
  cves_low_open: number
  cves_unscored_open: number
  servers_with_open_cves: number
  tool_poisoning_count: number
  injection_risk_count: number
  code_execution_count: number
  scanned_servers: number
  last_security_scan: string | null
}

// Cache the Supabase round-trip for 24h. Aggregate counts come from
// home_stats() — single source of truth shared with the homepage and blog
// posts. CVE data is refreshed daily by the security scan, so a day-old
// snapshot is acceptable. Bust on demand with `revalidateTag('security-page')`.
//
// Throwing on home_stats error is essential — if it returns null the page
// renders with all-zero stats, and unstable_cache would happily pin that
// hollow snapshot for 24h. Throwing keeps the cache unpinned so the next
// request retries.
// withRetry absorbs a one-off transient Supabase failure (cold connection,
// 57014 statement timeout) before the caller degrades. Retries stay inside the
// cached function so only the final successful result is cached; the deadline
// sits OUTSIDE the retry (lib/retry.ts) so it bounds the whole envelope.
//
// One retry (two attempts), and a 5s budget that MUST stay below the 6000ms
// liveDataOrNull default (lib/degrade.ts) the page calls with. The outer timer
// starts before unstable_cache's R2/D1 cache lookup and this one only after it,
// so the 1000ms margin absorbs that lookup: this deadline normally fires first;
// the outer liveDataOrNull race is the backstop (it also covers the cache
// lookup, which this deadline does not). Against anon's ~3s statement timeout a
// second attempt only fits if the first fails fast; a slow first failure simply
// runs out the clock. Worst case to the degraded render is ~5s + the lookup.
const SECURITY_BUDGET_MS = 5000

/** PostgREST's row cap. Open advisories on active servers number in the low hundreds. */
const OPEN_ADVISORY_LIMIT = 1000
/** Advisory cards rendered; the counters still cover every open advisory. */
const ADVISORY_LIST_LIMIT = 100

const getSecurityPageData = unstable_cache(
  () => withDeadline(withRetry(async () => {
    const supabase = createPublicClient()
    const [advisoriesResult, statsResult, fixedResult] = await Promise.all([
      // Open only. The list below is sorted worst-severity-first and sits
      // directly under the open_cves/cves_*_open counters, so it reads as
      // "current problems" — a resolved advisory (or one the daily scan closed
      // because its package was cleared or OSV withdrew it) belongs in the
      // fixed_cves counter, not in a critical-red row. Per-server history
      // stays available on /s/[slug], which renders open and fixed separately.
      //
      // Every open advisory on a server still in the catalog, not the newest
      // 100 of all of them: the counters above the list are computed from these
      // rows. home_stats counts advisory rows including those on archived
      // servers (about half of them) and counts one CVE once per affected
      // server, so its figures were roughly 3x the homepage's and described
      // servers this site no longer lists. A few hundred rows, cached 24h.
      supabase
        .from('security_advisories')
        .select('*, server:servers!inner(name, slug, is_archived)')
        .eq('status', 'open')
        .eq('server.is_archived', false)
        .order('published_at', { ascending: false })
        .limit(OPEN_ADVISORY_LIMIT),
      supabase.rpc('home_stats'),
      // Fixed advisories on the same population. Rows, not distinct ids: a fix
      // is shipped per server.
      supabase
        .from('security_advisories')
        .select('id, server:servers!inner(is_archived)', { count: 'exact', head: true })
        .eq('status', 'fixed')
        .eq('server.is_archived', false),
    ])
    // Same reasoning as home_stats below: the counters now come from these
    // rows, so a failed read would cache "0 open advisories" for a day.
    if (advisoriesResult.error || !advisoriesResult.data) {
      console.error('[security] advisories failed, refusing to cache:', advisoriesResult.error)
      throw new Error(`advisories failed: ${advisoriesResult.error?.message || 'no data'}`)
    }
    if (fixedResult.error) {
      console.warn('[security] fixed count failed (using home_stats):', fixedResult.error)
    }
    if (statsResult.error || !statsResult.data) {
      console.error('[security] home_stats failed — refusing to cache:', statsResult.error)
      throw new Error(`home_stats failed: ${statsResult.error?.message || 'no data'}`)
    }
    return {
      advisories: advisoriesResult.data as AdvisoryWithServer[],
      stats: statsResult.data as Partial<HomeStats>,
      fixedCount: fixedResult.error ? null : fixedResult.count,
    }
  }, { retries: 1 }), SECURITY_BUDGET_MS, 'security page data'),
  // v6: query narrowed to status='open' — the key must change or the 24h
  // cache would keep serving the old unfiltered rows.
  // v7: counters now derive from the advisory rows, which are no longer capped
  // at 100 or drawn from archived servers.
  ['security-page-data-v7'],
  { revalidate: 86400, tags: ['security-page'] },
)

export default async function SecurityPage() {
  // Same contract as the homepage: the fetcher still throws inside
  // unstable_cache so an empty advisory feed is never pinned, and the degraded
  // shell is chosen out here. This page especially must not render its zeros —
  // "0 open CVEs" reads as an all-clear security report rather than an outage.
  const data = await liveDataOrNull(getSecurityPageData)
  if (!data) return <LiveDataUnavailable title="Security data is temporarily unavailable" />

  const { advisories, stats } = data

  // Open figures come from the rows; home_stats still supplies the catalog
  // size and the tool-manifest counters, which are not advisory counts.
  const open = countOpenAdvisories(advisories)
  const openCount = open.advisories
  const serversWithCVEs = open.servers
  const severityCounts = countBySeverity(advisories)
  const fixedCount = data.fixedCount ?? stats?.fixed_cves ?? 0
  const totalServers = stats?.total_servers ?? 0
  const scannedServers = stats?.scanned_servers ?? 0
  const toolPoisoningCount = stats?.tool_poisoning_count ?? 0
  const injectionRiskCount = stats?.injection_risk_count ?? 0
  const codeExecutionCount = stats?.code_execution_count ?? 0

  const cleanServers = totalServers - serversWithCVEs
  const cleanPct = totalServers > 0 ? Math.floor((cleanServers / totalServers) * 1000) / 10 : 0
  const lastScanFormatted = stats?.last_security_scan
    ? new Date(stats.last_security_scan).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      })
    : null

  const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
  const sorted = [...advisories].sort((a, b) => {
    const sevDiff = (SEVERITY_ORDER[a.severity] ?? 5) - (SEVERITY_ORDER[b.severity] ?? 5)
    if (sevDiff !== 0) return sevDiff
    return new Date(b.published_at || 0).getTime() - new Date(a.published_at || 0).getTime()
  })
  const advList = sorted.slice(0, ADVISORY_LIST_LIMIT)

  return (
    <div className="max-w-[1200px] mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-text-primary mb-2">Security Advisories</h1>
        <p className="text-text-muted">
          Known vulnerabilities in MCP servers, tracked via{' '}
          <a href="https://osv.dev" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">OSV.dev</a>.
          Scanned daily. Scoring methodology is{' '}
          <Link href="/methodology" className="text-accent hover:text-accent-hover">open source</Link>.
        </p>
        {lastScanFormatted && (
          <p className="text-xs text-text-muted mt-1">Last scan: {lastScanFormatted}</p>
        )}
      </div>

      {/* Dashboard stats */}
      <div className="space-y-3 mb-8">
        {/* Overview row */}
        <div className="grid grid-cols-3 gap-3">
          <div className="border border-border rounded-md p-3 text-center">
            <div className="text-2xl font-bold text-red">{serversWithCVEs}</div>
            <div className="text-xs text-text-muted">Servers affected</div>
          </div>
          <div className="border border-border rounded-md p-3 text-center">
            <div className="text-2xl font-bold text-red">{openCount}</div>
            <div className="text-xs text-text-muted">Open advisories</div>
          </div>
          <div className="border border-border rounded-md p-3 text-center">
            <div className="text-2xl font-bold text-green">{fixedCount.toLocaleString('en-US')}</div>
            <div className="text-xs text-text-muted">Fixed</div>
          </div>
        </div>

        {/* Severity breakdown — open CVEs only */}
        <div className="border border-border rounded-md p-3">
          <div className="text-xs font-medium text-text-muted uppercase tracking-wide mb-2">Open advisories by severity</div>
          <div className="grid grid-cols-5 gap-3">
            <div className="text-center border-l-2 border-l-red pl-2">
              <div className="text-2xl font-bold text-red">{severityCounts.critical}</div>
              <div className="text-xs text-text-muted">Critical</div>
            </div>
            <div className="text-center border-l-2 border-l-red/60 pl-2">
              <div className="text-2xl font-bold text-text-primary">{severityCounts.high}</div>
              <div className="text-xs text-text-muted">High</div>
            </div>
            <div className="text-center border-l-2 border-l-yellow pl-2">
              <div className="text-2xl font-bold text-text-primary">{severityCounts.medium}</div>
              <div className="text-xs text-text-muted">Medium</div>
            </div>
            <div className="text-center border-l-2 border-l-border pl-2">
              <div className="text-2xl font-bold text-text-primary">{severityCounts.low}</div>
              <div className="text-xs text-text-muted">Low</div>
            </div>
            {severityCounts.info > 0 && (
              <div className="text-center border-l-2 border-l-border pl-2">
                <div className="text-2xl font-bold text-text-muted">{severityCounts.info}</div>
                <div className="text-xs text-text-muted">Unscored</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Beyond CVEs */}
      <div className="border border-border rounded-md p-4 mb-4">
        <div className="text-xs font-medium text-text-muted uppercase tracking-wide mb-3">Beyond CVEs - AI-specific threats</div>
        <div className="grid grid-cols-3 gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-red/10 flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="alert" size={16} style={{ color: 'var(--red)' }} />
            </div>
            <div>
              <div className="text-xl font-bold text-text-primary">{toolPoisoningCount}</div>
              <div className="text-xs font-medium text-text-primary">Tool poisoning</div>
              <div className="text-xs text-text-muted mt-0.5">Hidden instructions in tool descriptions that manipulate the AI</div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-yellow/10 flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="alertCircle" size={16} style={{ color: 'var(--yellow)' }} />
            </div>
            <div>
              <div className="text-xl font-bold text-text-primary">{injectionRiskCount}</div>
              <div className="text-xs font-medium text-text-primary">Injection risk</div>
              <div className="text-xs text-text-muted mt-0.5">Prompt injection patterns like &ldquo;ignore previous instructions&rdquo;</div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded bg-red/10 flex items-center justify-center shrink-0 mt-0.5">
              <Icon name="terminal" size={16} style={{ color: 'var(--red)' }} />
            </div>
            <div>
              <div className="text-xl font-bold text-text-primary">{codeExecutionCount}</div>
              <div className="text-xs font-medium text-text-primary">Code execution</div>
              <div className="text-xs text-text-muted mt-0.5">Servers with shell, eval, or subprocess tool patterns</div>
            </div>
          </div>
        </div>
        <p className="text-xs text-text-muted mt-3">
          Computed against the <strong className="text-text-primary tabular-nums">{scannedServers.toLocaleString()}</strong> servers
          {totalServers > 0 && ` (${((scannedServers / totalServers) * 100).toFixed(1)}% of the catalog)`}
          {' '}whose tool manifests were successfully fetched. Counts exclude servers without a live endpoint - the true surface is likely larger.
        </p>
      </div>

      {/* Clean server highlight */}
      <div className="border border-green/30 rounded-md p-4 bg-green/5 mb-8 flex items-center gap-3">
        <span className="text-2xl">&#x2713;</span>
        <div>
          <p className="text-sm font-medium text-text-primary">
            {cleanPct}% of servers have no open advisories
          </p>
          <p className="text-xs text-text-muted">
            {cleanServers.toLocaleString()} of {totalServers.toLocaleString()} tracked servers are clean.
            {serversWithCVEs ? ` ${serversWithCVEs} server${serversWithCVEs !== 1 ? 's' : ''} have open vulnerabilities.` : ''}
          </p>
        </div>
      </div>

      {/* Advisory list */}
      <h2 className="text-lg font-semibold text-text-primary mb-1">Open advisories</h2>
      <p className="text-xs text-text-muted mb-4">
        One entry per affected server, worst severity first.
        {sorted.length > advList.length && ` Showing ${advList.length} of ${sorted.length}.`}
      </p>
      <div className="space-y-3">
        {advList.map(adv => (
          <div key={adv.id} className={`border border-border border-l-3 ${SEVERITY_BORDER[adv.severity] || 'border-l-border'} rounded-md p-4`}>
            {/* Header row */}
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              <span className={`text-xs px-1.5 py-0.5 rounded font-medium uppercase ${SEVERITY_COLOR[adv.severity] || SEVERITY_COLOR.info}`}>
                {adv.severity}
              </span>
              {adv.cvss_score != null && (
                <span className="text-xs text-text-muted tabular-nums">CVSS {adv.cvss_score}</span>
              )}
              {adv.cve_id && (
                <code className="text-xs text-text-muted">{adv.cve_id}</code>
              )}
              <span className={`text-xs px-1.5 py-0.5 rounded ${adv.status === 'fixed' ? 'bg-green/10 text-green' : 'bg-red/10 text-red'}`}>
                {adv.status}
              </span>
              {adv.published_at && (
                <span className="text-xs text-text-muted ml-auto">{timeAgo(adv.published_at)}</span>
              )}
            </div>

            {/* Title */}
            <p className="text-sm font-medium text-text-primary">{adv.title}</p>

            {/* Description */}
            {adv.description && (
              <p className="text-xs text-text-muted mt-1 line-clamp-2">{adv.description}</p>
            )}

            {/* Details row */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-text-muted">
              {adv.server && (
                <Link href={`/s/${adv.server.slug}`} className="text-accent hover:text-accent-hover font-medium">
                  {adv.server.name}
                </Link>
              )}
              {adv.affected_versions && (
                <span>Affected: <code>{adv.affected_versions}</code></span>
              )}
              {adv.fixed_version && (
                <span className="text-green">Fixed in <code>{adv.fixed_version}</code></span>
              )}
              {adv.published_at && (
                <span>{new Date(adv.published_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
              )}
              {adv.source_url && (
                <a href={adv.source_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">
                  source &rarr;
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

      {advList.length === 0 && (
        <div className="text-center py-12 border border-border rounded-md">
          <p className="text-lg font-medium text-text-primary mb-1">No security advisories found</p>
          <p className="text-sm text-text-muted">All tracked servers are clean. CVEs are checked daily via OSV.dev.</p>
        </div>
      )}

      {/* Footer */}
      <div className="mt-8 pt-6 border-t border-border text-sm text-text-muted">
        <p>
          Vulnerability data sourced from <a href="https://osv.dev" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">OSV.dev</a> (Google&apos;s open-source vulnerability database).
          Covers npm and PyPI ecosystems. Scanned daily at 5:00 UTC.
          {' '}<Link href="/methodology" className="text-accent hover:text-accent-hover">How we score security &rarr;</Link>
        </p>
      </div>
    </div>
  )
}
