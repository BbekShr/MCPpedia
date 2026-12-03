import { CATEGORIES, CATEGORY_LABELS } from '@/lib/constants'
import type { Category } from '@/lib/constants'
import { HOMEPAGE_USECASES, type UseCaseTileData } from '@/components/home/UseCases'
import type { HomeCategory } from '@/components/home/CategoriesGrid'

/**
 * Shaping of the two homepage aggregate RPCs into tiles.
 *
 * Extracted from app/page.tsx so the null/empty rule below is unit-testable —
 * it is the whole point of S81 and is easy to regress back into `?? {}`.
 *
 * Both RPCs are now backed by the `home_aggregates_cache` snapshot
 * (supabase/migrations/20260801120000_home_aggregates_snapshot_cache.sql). An
 * unseeded snapshot is a SUCCESSFUL response carrying `data: null`, and a
 * snapshot missing the key is the same. Neither is an error, so the guard has to
 * cover all three of error / null / empty-object — otherwise a missing snapshot
 * renders as a grid of literal zeros ("0 servers" on every tile), which is a
 * visible falsehood that unstable_cache then pins for 24h. Returning null makes
 * the page OMIT the section instead.
 */

/** A supabase-js single-RPC result, narrowed to what the mapping needs. */
export type RpcResult = { data: unknown; error: unknown }

type UseCaseRpcEntry = {
  count: number
  top: { slug: string; name: string; homepage_url: string | null; author_github: string | null }[]
}

/** True when the result carries no usable aggregate — see the module doc. */
function isAbsent(result: RpcResult): boolean {
  return (
    result.error != null ||
    result.data == null ||
    Object.keys(result.data as Record<string, unknown>).length === 0
  )
}

/** Homepage "Browse by use case" tiles, or null to omit the section. */
export function buildUseCaseTiles(result: RpcResult): UseCaseTileData[] | null {
  if (isAbsent(result)) return null
  const useCaseData = result.data as Record<string, UseCaseRpcEntry>

  return HOMEPAGE_USECASES.map(uc => ({
    id: uc.id,
    title: uc.title,
    subtitle: uc.subtitle,
    accent: uc.accent,
    count: useCaseData[uc.id]?.count ?? 0,
    top: useCaseData[uc.id]?.top ?? [],
  }))
}

/**
 * Homepage "Browse by category" tiles, or null to omit the grid.
 *
 * The RPC returns `{ [slug]: count }` for every category with >=1 non-archived
 * server; projecting onto the canonical CATEGORIES list keeps all 22 tiles
 * rendered, so a genuinely empty category still shows a 0 tile. That is
 * unrelated to the absent-snapshot case above, which drops the grid entirely.
 */
export function buildCategoryTiles(result: RpcResult): HomeCategory[] | null {
  if (isAbsent(result)) return null
  const countsBySlug = result.data as Record<string, number>

  const categoryCounts = CATEGORIES.map(slug => ({
    slug,
    label: CATEGORY_LABELS[slug as Category],
    count: countsBySlug[slug] ?? 0,
  }))

  // Mark the top 3 non-empty categories as "Hot" — gentle visual cue without
  // requiring time-series data.
  const hotSet = new Set(
    [...categoryCounts]
      .filter(c => c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map(c => c.slug),
  )

  return categoryCounts.map(c => ({ ...c, hot: hotSet.has(c.slug) }))
}

type FeaturedCandidate = { slug: string; name: string; tagline: string | null }

// Same name AND tagline is the same project listed twice (a repo that moved
// orgs is registered under both URLs, so the repo URL cannot be the key).
// Name alone would merge unrelated servers called "mcp-server".
const featuredKey = (s: FeaturedCandidate) => `${s.name}|${s.tagline ?? ''}`.toLowerCase()

/**
 * Editor's Picks: the top `count` candidates after dropping `excludeSlug` and
 * any project already shown. `candidates` must already be in score order.
 */
export function pickTopFeatured<T extends FeaturedCandidate>(
  candidates: T[],
  pinned: T | T[] | null,
  excludeSlug: string,
  count: number,
): T[] {
  if (count <= 0) return []
  const seen = new Set((Array.isArray(pinned) ? pinned : pinned ? [pinned] : []).map(featuredKey))
  const picks: T[] = []
  for (const c of candidates) {
    if (c.slug === excludeSlug || seen.has(featuredKey(c))) continue
    seen.add(featuredKey(c))
    picks.push(c)
    if (picks.length === count) break
  }
  return picks
}

/**
 * Collapse an advisory feed to one row per CVE.
 *
 * A dependency CVE is recorded once per server that ships the dependency, so
 * the newest rows are routinely the same advisory four times over. The first
 * row for each id is kept and `also_affects` counts the repeats seen in the
 * window, which makes it a floor, not a total. `rows` must be newest first.
 */
export function dedupeAdvisories<
  T extends { id: string; cve_id: string | null; also_affects: number },
>(rows: T[], count: number): T[] {
  const byKey = new Map<string, T>()
  for (const row of rows) {
    const key = row.cve_id ?? row.id
    const kept = byKey.get(key)
    if (kept) kept.also_affects += 1
    else byKey.set(key, { ...row, also_affects: 0 })
  }
  return [...byKey.values()].slice(0, count)
}

/** Distinct advisories and distinct servers across a set of open advisory rows. */
export function countOpenAdvisories(
  rows: { cve_id: string | null; server_id: string }[],
): { advisories: number; servers: number } {
  const ids = new Set<string>()
  const servers = new Set<string>()
  let unnamed = 0
  for (const row of rows) {
    if (row.cve_id) ids.add(row.cve_id)
    else unnamed += 1
    servers.add(row.server_id)
  }
  return { advisories: ids.size + unnamed, servers: servers.size }
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

/**
 * Open advisories per severity, each advisory counted once. An advisory
 * recorded against several servers takes the worst severity any row gives it,
 * so the five buckets always sum to countOpenAdvisories().advisories.
 */
export function countBySeverity(
  rows: { cve_id: string | null; severity: string }[],
): Record<'critical' | 'high' | 'medium' | 'low' | 'info', number> {
  const worst = new Map<string, string>()
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  const bucket = (sev: string) => (sev in counts ? (sev as keyof typeof counts) : 'info')
  for (const row of rows) {
    if (!row.cve_id) {
      counts[bucket(row.severity)] += 1
      continue
    }
    const seen = worst.get(row.cve_id)
    if (seen === undefined || (SEVERITY_RANK[row.severity] ?? 5) < (SEVERITY_RANK[seen] ?? 5)) {
      worst.set(row.cve_id, row.severity)
    }
  }
  for (const sev of worst.values()) counts[bucket(sev)] += 1
  return counts
}
