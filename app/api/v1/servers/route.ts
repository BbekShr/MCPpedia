import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sanitizeSearchQuery } from '@/lib/validators'
import { rateLimitIp, getClientIp } from '@/lib/rate-limit'
import { rankByOwnDownloads } from '@/lib/npm-ownership'

const MAX_LIMIT = 100
const DEFAULT_LIMIT = 20
// Cap deep-offset scans: paging past this against the shared DB is pure cost with
// no legitimate use — beyond it, keyset/filtered queries are the intended path.
const MAX_OFFSET = 10_000
// Rows read for sort=downloads before the own-package filter (PostgREST's cap).
const DOWNLOADS_WINDOW = 1000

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
    'github_url', 'npm_package', 'pip_package', 'homepage_url',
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
}

interface RankRow {
  slug: string
  npm_package: string | null
  github_url: string | null
  npm_weekly_downloads: number
}
