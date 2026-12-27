import { createHash } from 'node:crypto'

/**
 * Files the scheduled bots commit. A deploy that only changes these must keep
 * the previous build ID.
 *
 * Every path here has to be safe to serve next to cache entries rendered by an
 * earlier deploy: read on the server only (so no browser chunk changes), listed
 * as `@source not` in app/globals.css (so no stylesheet changes), and shown on pages that are prerendered, which each deploy uploads again.
 * `/compare/<a>-vs-<b>` pages outside the prerendered set pick up a new pair
 * list when they next revalidate.
 *
 * data/skills.json is left out on purpose: it is bundled into a browser chunk,
 * so changing it renames a file that older cached pages could still point at.
 */
const CONTENT_PATHS = ['content/blog/', 'data/blog-index.json', 'data/comparison-pairs.json']

/**
 * Derive a build ID from `git ls-files -s` output (mode, blob hash and path of
 * every tracked file) plus the public env values inlined into the bundle.
 *
 * OpenNext keys the whole R2 page cache by build ID. Next's default is random,
 * so each daily bot commit used to throw the cache away and crawlers made the
 * Worker and the database render the catalog again (BACKLOG M22).
 */
export function buildIdFrom(lsFiles: string, env: Record<string, string | undefined>): string {
  const files = lsFiles
    .split('\n')
    .filter(Boolean)
    .filter(line => {
      const path = line.slice(line.indexOf('\t') + 1)
      return !CONTENT_PATHS.some(p => (p.endsWith('/') ? path.startsWith(p) : path === p))
    })
  if (files.length === 0) throw new Error('build-id: git listed no source files')

  const publicEnv = Object.keys(env)
    .filter(k => k.startsWith('NEXT_PUBLIC_'))
    .sort()
    .map(k => `${k}=${env[k]}`)

  return createHash('sha256').update([...files, ...publicEnv].join('\n')).digest('hex').slice(0, 20)
}
