import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sanitizeSearchQuery, sanitizeFilterValue } from '@/lib/validators'
import { rateLimitIp, getClientIp } from '@/lib/rate-limit'
import {
  rankByOwnDownloads,
  npmPackageBelongsToRepo,
  pipPackageBelongsToRepo,
  looksLikeMcpPackage,
  normalizePipName,
} from '@/lib/npm-ownership'

const MAX_LIMIT = 100
const DEFAULT_LIMIT = 20
// Cap deep-offset scans: paging past this against the shared DB is pure cost with
// no legitimate use — beyond it, keyset/filtered queries are the intended path.
const MAX_OFFSET = 10_000
// Rows read for sort=downloads before the own-package filter (PostgREST's cap).
const DOWNLOADS_WINDOW = 1000
// Exact-match lookups: values accepted per parameter, and candidate rows read
// before the ownership filter (PostgREST's cap).
const MAX_LOOKUP_VALUES = 25
const LOOKUP_WINDOW = 1000

const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/
const PIP_NAME = /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/
const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/

/** Comma-separated, lowercased, deduped; anything not shaped like `pattern` is dropped. */
function lookupValues(raw: string | null, pattern: RegExp): string[] {
  if (!raw) return []
  const values = raw.split(',').map(v => v.trim().toLowerCase()).filter(v => v.length <= 214 && pattern.test(v))
  return [...new Set(values)]
}

function hostOf(url: string | null): string | null {
  try {
    return url ? new URL(url).host.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * Public API: GET /api/v1/servers
 *
 * Query parameters:
 *   q          - Full-text search query
 *   category   - Filter by category (e.g., "developer-tools", "productivity")
 *   status     - Filter by health status (active, maintained, stale, abandoned)
 *   transport  - Filter by transport (stdio, sse, http)
 *   min_score  - Minimum MCPpedia score (0-100)
 *   sort       - Sort by: score (default), stars, downloads, newest, name.
 *                `downloads` lists only servers whose npm package is published
 *                from their own repo, one per package, drawn from the 1,000
 *                most-downloaded matches; `total` is the size of that list.
 *   npm_package - Exact npm package name(s), comma-separated (max 25). Returns
 *                at most one server per package, and only a server whose repo
 *                corroborates that package — rows that merely mention it in
 *                a README are never returned.
 *   pip_package - Exact PyPI package name(s), comma-separated (max 25). Same
 *                rule: only a server whose repo is named for the package.
 *   remote_host - Host(s) of a remote MCP endpoint, comma-separated (max 25).
 *                Returns the servers whose `remote_url` is on that host.
 *                The three lookups combine as a union, and with the filters
 *                above; `sort` and `offset` do not apply to them.
 *   limit      - Results per page (max 100, default 20)
 *   offset     - Pagination offset (default 0, capped at 10000)
 *
 * Rate limited to 60 requests/minute per IP. The list response returns server
 * metadata + scores but NOT the full tools/resources/prompts schemas — fetch a
 * single server for those.
 *
 * Response: { servers: [...], total: number, limit: number, offset: number }
 */
export async function GET(request: NextRequest) {
  const rl = await rateLimitIp(getClientIp(request), 'v1-servers', 60, 60_000)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limited' }, { status: 429, headers: { 'Access-Control-Allow-Origin': '*' } })
  }

  const { searchParams } = request.nextUrl
  const q = searchParams.get('q') || ''
  const category = searchParams.get('category') || ''
  const status = searchParams.get('status') || ''
  const transport = searchParams.get('transport') || ''
  const minScore = parseInt(searchParams.get('min_score') || '0', 10)
  const sort = searchParams.get('sort') || 'score'
  const limit = Math.min(parseInt(searchParams.get('limit') || String(DEFAULT_LIMIT), 10), MAX_LIMIT)
  const rawOffset = parseInt(searchParams.get('offset') || '0', 10)
  const offset = Math.min(Math.max(Number.isNaN(rawOffset) ? 0 : rawOffset, 0), MAX_OFFSET)

  const supabase = await createClient()

  // Select only public-safe fields
  const fields = [
    'slug', 'name', 'tagline', 'description',
    'github_url', 'npm_package', 'pip_package', 'remote_url', 'homepage_url',
    'license', 'author_name', 'author_github', 'author_type',
    'transport', 'compatible_clients', 'install_configs',
    'categories', 'tags',
    'github_stars', 'github_last_commit', 'npm_weekly_downloads',
    'health_status', 'verified',
    'score_total', 'score_security', 'score_maintenance',
    'score_documentation', 'score_compatibility', 'score_efficiency',
    'cve_count', 'has_authentication',
    'total_tool_tokens', 'token_efficiency_grade',
    // The full tools/resources/prompts JSONB is intentionally NOT returned by the
    // list endpoint — it is the heaviest payload on the shared DB and a list view
    // does not need per-tool schemas. Fetch a single server for the full detail.
  ].join(', ')

  // Applied to every query below, so the downloads ranking and the plain list
  // can never disagree about which servers match.
  const filtered = (columns: string, count?: 'estimated') => {
    let query = supabase
      .from('servers')
      .select(columns, count ? { count } : undefined)
      .eq('is_archived', false)
    if (q) {
      const safe = sanitizeSearchQuery(q)
      if (safe) query = query.or(`name.ilike.%${safe}%,tagline.ilike.%${safe}%,description.ilike.%${safe}%`)
    }
    if (category) query = query.contains('categories', [category])
    if (status) query = query.eq('health_status', status)
    if (transport) query = query.contains('transport', [transport])
    if (minScore > 0) query = query.gte('score_total', minScore)
    return query
  }

  const npmNames = lookupValues(searchParams.get('npm_package'), NPM_NAME)
  const pipNames = lookupValues(searchParams.get('pip_package'), PIP_NAME)
  const remoteHosts = lookupValues(searchParams.get('remote_host'), HOST_NAME)
  if (['npm_package', 'pip_package', 'remote_host'].some(p => searchParams.has(p))) {
    if (Math.max(npmNames.length, pipNames.length, remoteHosts.length) > MAX_LOOKUP_VALUES) {
      return NextResponse.json(
        { error: `At most ${MAX_LOOKUP_VALUES} values per lookup parameter` },
        { status: 400, headers: { 'Access-Control-Allow-Origin': '*' } },
      )
    }
    return lookupResponse()
  }

  if (sort === 'downloads') return downloadsResponse()

  // `estimated`, NOT `exact`: an exact window-count over the ~46k-row servers
  // table exceeds anon's 3s statement timeout and 500s this endpoint
  // (`canceling statement due to statement timeout`). `total` becomes a planner
  // estimate for large result sets and stays exact for small filtered ones.
  let query = filtered(fields, 'estimated')

  // Sort
  switch (sort) {
    case 'stars':
      query = query.order('github_stars', { ascending: false })
      break
    case 'newest':
      query = query.order('created_at', { ascending: false })
      break
    case 'name':
      query = query.order('name', { ascending: true })
      break
    default:
      query = query.order('score_total', { ascending: false })
  }

  query = query.range(offset, offset + limit - 1)

  const { data, count, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return listResponse(data || [], count || 0)

  function listResponse(servers: unknown[], total: number) {
    return NextResponse.json(
      { servers, total, limit, offset },
      {
        headers: {
          'Cache-Control': 'public, max-age=60, s-maxage=300',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET',
        },
      },
    )
  }

  /**
   * sort=downloads. Ordering by npm_weekly_downloads alone ranks mis-scrapes:
   * npm_package is read off README install lines, so hundreds of rows carry
   * someone else's package and its download count (lib/npm-ownership.ts). The
   * ownership check is not expressible in PostgREST, so this is two reads: a
   * narrow window to rank in memory, then the full fields for one page of it.
   */
  async function downloadsResponse() {
    const window = await filtered('slug, npm_package, github_url, npm_weekly_downloads')
      .gt('npm_weekly_downloads', 0)
      .order('npm_weekly_downloads', { ascending: false })
      .limit(DOWNLOADS_WINDOW)
    if (window.error) {
      return NextResponse.json({ error: window.error.message }, { status: 500 })
    }

    const ranked = rankByOwnDownloads((window.data ?? []) as unknown as RankRow[], DOWNLOADS_WINDOW)
    const pageSlugs = ranked.slice(offset, offset + limit).map(r => r.slug)
    if (pageSlugs.length === 0) return listResponse([], ranked.length)

    const page = await supabase.from('servers').select(fields).in('slug', pageSlugs)
    if (page.error) {
      return NextResponse.json({ error: page.error.message }, { status: 500 })
    }
    // `in` returns rows in table order, not ranked order.
    const bySlug = new Map(((page.data ?? []) as unknown as { slug: string }[]).map(r => [r.slug, r]))
    return listResponse(
      pageSlugs.flatMap(slug => bySlug.get(slug) ?? []),
      ranked.length,
    )
  }

  /**
   * npm_package= / pip_package= / remote_host=. "Which catalog server is this
   * package?" cannot be answered by equality alone: dozens of rows claim
   * `@modelcontextprotocol/server-filesystem` because their README mentions it.
   * So, like sort=downloads, this reads a narrow candidate window, keeps only
   * the rows whose repo corroborates the package (lib/npm-ownership.ts), one
   * per package, and then reads the full fields for those. A package nobody
   * verifiably owns returns nothing rather than a guess.
   *
   * Two refinements, both from real rows. A repo that is simply NAMED like the
   * package corroborates it too (a fork called `playwright-mcp`, any of the
   * repos called `skills`), so candidates are read most-starred first: the
   * upstream outranks its namesakes. And a generic non-MCP package (`skills`,
   * `n8n`) must also look like an MCP package, as on the downloads ranking.
   */
  async function lookupResponse() {
    const narrow = 'slug, npm_package, pip_package, remote_url, github_url'
    const candidates = (extend: (query: ReturnType<typeof filtered>) => ReturnType<typeof filtered>) =>
      extend(filtered(narrow)).order('github_stars', { ascending: false, nullsFirst: false }).limit(LOOKUP_WINDOW)

    // PyPI names are stored as scraped, so ask for the common spellings and
    // compare normalized after the read.
    const pipSpellings = [...new Set(pipNames.flatMap(n => {
      const norm = normalizePipName(n)
      return [n, norm, norm.replace(/-/g, '_')]
    }))]
    // sanitizeFilterValue can only widen the pattern; the host is compared
    // exactly below.
    const hostFilter = remoteHosts
      .flatMap(h => ['https', 'http'].map(scheme => `remote_url.ilike.${sanitizeFilterValue(`${scheme}://${h}`)}%`))
      .join(',')

    const [npm, pip, remote] = await Promise.all([
      npmNames.length ? candidates(query => query.in('npm_package', npmNames)) : null,
      pipSpellings.length ? candidates(query => query.in('pip_package', pipSpellings)) : null,
      hostFilter ? candidates(query => query.or(hostFilter)) : null,
    ])
    const failed = [npm, pip, remote].find(r => r?.error)
    if (failed?.error) {
      return NextResponse.json({ error: failed.error.message }, { status: 500 })
    }
    const rows = (r: typeof npm) => (r?.data ?? []) as unknown as LookupRow[]

    const slugs = new Set<string>()
    // Rows arrive most-starred first, so the first corroborated row per package wins.
    const claimed = new Set<string>()
    for (const row of rows(npm)) {
      const pkg = row.npm_package?.toLowerCase()
      if (!pkg || claimed.has(pkg)) continue
      if (!npmPackageBelongsToRepo(pkg, row.github_url) || !looksLikeMcpPackage(pkg, row.github_url)) continue
      claimed.add(pkg)
      slugs.add(row.slug)
    }
    const wantedPip = new Set(pipNames.map(normalizePipName))
    for (const row of rows(pip)) {
      const pkg = row.pip_package ? normalizePipName(row.pip_package) : ''
      const key = `pip:${pkg}`
      if (!wantedPip.has(pkg) || claimed.has(key)) continue
      if (!pipPackageBelongsToRepo(pkg, row.github_url) || !looksLikeMcpPackage(pkg, row.github_url)) continue
      claimed.add(key)
      slugs.add(row.slug)
    }
    for (const row of rows(remote)) {
      const host = hostOf(row.remote_url)
      if (host && remoteHosts.includes(host)) slugs.add(row.slug)
    }

    const pageSlugs = [...slugs].slice(0, MAX_LIMIT)
    if (pageSlugs.length === 0) return listResponse([], 0)
    const page = await supabase
      .from('servers')
      .select(fields)
      .in('slug', pageSlugs)
      .order('score_total', { ascending: false })
    if (page.error) {
      return NextResponse.json({ error: page.error.message }, { status: 500 })
    }
    return listResponse(page.data ?? [], slugs.size)
  }
}

interface LookupRow {
  slug: string
  npm_package: string | null
  pip_package: string | null
  remote_url: string | null
  github_url: string | null
}

interface RankRow {
  slug: string
  npm_package: string | null
  github_url: string | null
  npm_weekly_downloads: number
}
