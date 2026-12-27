/**
 * On-demand page revalidation for bots, plus the one rule that decides when a
 * star write needs it.
 *
 * /s/<slug> caches its metadata for 30 days, and whether that metadata says
 * `noindex` depends on GitHub stars and own-package downloads (lib/seo.tsx). The sitemap re-reads stars
 * daily. So a server that crosses the star floor would sit in the sitemap while
 * its cached page still says noindex, or the reverse, until the cache expires.
 * The bots that write stars call this for the slugs that crossed.
 */
import { INDEX_MIN_STARS } from '../../lib/seo'

/** /api/revalidate accepts at most this many paths per request. */
const MAX_PATHS_PER_REQUEST = 200

/** Did a star write move the server across the indexing floor, in either direction? */
export function crossesIndexFloor(before: number | null | undefined, after: number | null | undefined): boolean {
  return (before ?? 0) >= INDEX_MIN_STARS !== (after ?? 0) >= INDEX_MIN_STARS
}

/**
 * Ask the site to rebuild these paths. Never throws: the bot's data write has
 * already succeeded and the cache heals itself when its window expires.
 */
export async function revalidatePaths(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const siteUrl = process.env.SITE_URL
  const secret = process.env.REVALIDATE_SECRET
  if (!siteUrl || !secret) {
    console.log(`Skipping revalidation of ${paths.length} path(s): SITE_URL or REVALIDATE_SECRET not set.`)
    return
  }
  for (let i = 0; i < paths.length; i += MAX_PATHS_PER_REQUEST) {
    const batch = paths.slice(i, i + MAX_PATHS_PER_REQUEST)
    try {
      const res = await fetch(`${siteUrl.replace(/\/$/, '')}/api/revalidate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify({ paths: batch }),
      })
      if (!res.ok) console.warn(`Revalidation returned ${res.status} for ${batch.length} path(s)`)
      else console.log(`Revalidated ${batch.length} path(s)`)
    } catch (err) {
      console.warn(`Revalidation failed: ${String(err)}`)
    }
  }
}
