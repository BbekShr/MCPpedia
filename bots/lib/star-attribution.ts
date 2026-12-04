/**
 * Star attribution — decide whether a repo's star count belongs to a server.
 *
 * `github_stars` is written from the GitHub repo behind `github_url`. For a
 * server discovered on npm that url is the package's `repository` field, which
 * for a monorepo package points at the WHOLE repo. The catalog was therefore
 * crediting each package with its host repo's entire following:
 *
 *   eslint-plugin-react-hooks  248,006 stars  (facebook/react)
 *   @deepseek-ai/dsh-mcp-client 201,958 stars  (deepseek-ai/deepseek-harness)
 *   @babel/plugin-syntax-*      43,985 stars each (babel/babel, three of them)
 *
 * That is not cosmetic. Stars are worth up to 5 maintenance points in
 * lib/scoring.ts, and bots/track-trending.ts only examines the top 500 servers
 * by star count — so inflated rows both score above their merit and crowd
 * genuine movers off the trending list, taking their fabricated "gains" (the
 * host repo's movement) with them.
 *
 * Two independent signals say "this server is not the repo":
 *
 *  1. npm's `repository.directory` — the canonical declaration that a package
 *     lives in a subdirectory of a larger repo. Catches vite, context7,
 *     eslint-plugin-react-hooks, dsh-mcp-client.
 *     The same declaration can live in the url itself instead: Babel's
 *     packuments store `https://github.com/babel/babel/tree/master/packages/<pkg>`
 *     with no `directory`, so a `/tree/<branch>/<path>` github_url counts too.
 *  2. More than one catalog server resolving to the same repo — whoever owns
 *     those stars, they cannot belong to several servers at once. Catches the
 *     monorepos that never declared a directory (babel/babel,
 *     modelcontextprotocol/servers).
 *
 * Neither signal alone is sufficient: of the 30 highest-star npm-backed
 * servers, only 12 declare a directory.
 *
 * Servers that lose an inherited count are not left unrepresented. Package
 * popularity is carried by `npm_weekly_downloads`, which scoreMaintenance
 * rewards separately (0-5). Stars measure a repository; downloads measure the
 * package. Using the right one for each is the fix.
 */

/** Normalise a git/npm repository URL to `host/owner/repo` for comparison. */
export function normalizeRepoUrl(url: string | null | undefined): string | null {
  if (!url) return null
  // Lowercase FIRST. Stripping the scheme with a case-sensitive pattern before
  // folding case leaves `HTTPS://GitHub.com/x` as its own key, which splits one
  // repo across two census entries and lets the inherited stars through.
  const cleaned = url
    .trim()
    .toLowerCase()
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@/, 'https://')
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^https?:\/\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
  return cleaned || null
}

/**
 * Reduce a repository URL to `host/owner/repo`, dropping any `/tree/…` subpath,
 * `#fragment` or `?query`. This is the key for "is this the same repository?":
 * the shared-repo census must count a `/tree/main/packages/x` url against its
 * repo, or every package of a monorepo gets its own key and a count of 1.
 */
export function repoKey(url: string | null | undefined): string | null {
  const normalized = normalizeRepoUrl(url?.replace(/[#?].*$/, ''))
  if (!normalized) return null
  const [host, owner, repo] = normalized.replace(/^www\./, '').split('/')
  return owner && repo ? `${host}/${owner}/${repo.replace(/\.git$/, '')}` : null
}

/**
 * Does a GitHub url point into a subdirectory of its repo
 * (`github.com/<owner>/<repo>/tree/<branch>/<path>`)? A bare `/tree/<branch>`
 * is the repo root and does not count.
 */
export function isRepoSubdirectoryUrl(url: string | null | undefined): boolean {
  const normalized = normalizeRepoUrl(url?.replace(/[#?].*$/, ''))
  if (!normalized) return false
  return /^(www\.)?github\.com\/[^/]+\/[^/]+\/tree\/[^/]+\/[^/]/.test(normalized)
}

export interface AttributionInput {
  /** The server's stored github_url; a `/tree/<branch>/<path>` form marks a subdirectory. */
  githubUrl?: string | null
  /** npm's `repository.directory`, when the package declares one. */
  npmDirectory?: string | null
  /** How many non-archived catalog servers resolve to this same repo. */
  serversSharingRepo?: number
}

export interface AttributionVerdict {
  /** May this server be credited with the repo's star count? */
  attribute: boolean
  /** Machine-readable cause, for logging and the backfill's dry run. */
  reason: 'own-repo' | 'monorepo-subdirectory' | 'repo-shared-by-multiple-servers'
}

/**
 * A package in a subdirectory is not the repository, and a repository claimed
 * by several servers cannot have its following assigned to any one of them.
 * Anything else is treated as owning its repo — the default stays permissive so
 * a missing npm lookup never silently zeroes a legitimate count.
 */
export function decideStarAttribution(input: AttributionInput): AttributionVerdict {
  const dir = input.npmDirectory?.trim().replace(/^\.?\//, '').replace(/\/+$/, '')
  if ((dir && dir !== '.') || isRepoSubdirectoryUrl(input.githubUrl)) {
    return { attribute: false, reason: 'monorepo-subdirectory' }
  }
  if ((input.serversSharingRepo ?? 1) > 1) {
    return { attribute: false, reason: 'repo-shared-by-multiple-servers' }
  }
  return { attribute: true, reason: 'own-repo' }
}

/**
 * Read `repository.directory` off the npm packument for `packageName`.
 *
 * Returns null both when the package declares no directory and when the lookup
 * fails — a registry hiccup must not be read as "this is a monorepo package"
 * and wipe a real star count. The shared-repo signal still applies either way.
 *
 * Pass the server's `githubUrl` and the directory only counts when the package
 * is published from that repo. `npm_package` is often a name scraped off a
 * README's tooling line (see lib/npm-package-denylist.ts), and such a package's
 * directory says nothing about the server: samugit83/redamon was stored with
 * `prisma`, whose packument reads `prisma/prisma` + `packages/prisma`, so the
 * server's own repo was judged a monorepo subdirectory and its stars zeroed.
 */
export async function fetchNpmRepositoryDirectory(
  packageName: string,
  githubUrl?: string | null,
): Promise<string | null> {
  try {
    // Full packument, NOT the abbreviated `application/vnd.npm.install-v1+json`
    // document: the abbreviated form omits `repository` altogether, so asking
    // for it makes this function return null for every package and silently
    // disables the monorepo signal.
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`, {
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const body = await res.json() as {
      'dist-tags'?: Record<string, string>
      versions?: Record<string, { repository?: unknown }>
      repository?: unknown
    }
    const latest = body['dist-tags']?.latest
    const repo = (latest && body.versions?.[latest]?.repository) || body.repository
    if (repo && typeof repo === 'object' && 'directory' in repo) {
      const { directory: dir, url } = repo as { directory?: unknown; url?: unknown }
      if (githubUrl !== undefined && !npmRepoMatchesGithub(typeof url === 'string' ? url : null, githubUrl)) {
        return null
      }
      return typeof dir === 'string' && dir.trim() ? dir : null
    }
    return null
  } catch {
    return null
  }
}

/**
 * Read the repository URL off the npm packument for `packageName`, preferring
 * the latest version's `repository` over the top-level one.
 *
 * Returns null when the package does not exist (404) or declares no
 * repository, and `undefined` when the lookup itself failed (rate limit, 5xx,
 * network). The two must stay distinct: a caller that writes on a failed
 * lookup can drop a correct package for good, since the row may never be
 * selected again.
 */
export async function fetchNpmRepositoryUrl(packageName: string): Promise<string | null | undefined> {
  try {
    // Full packument for the same reason as fetchNpmRepositoryDirectory: the
    // abbreviated document has no `repository` field at all.
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`, {
      headers: { Accept: 'application/json' },
    })
    if (res.status === 404) return null
    if (!res.ok) return undefined
    const body = await res.json() as {
      'dist-tags'?: Record<string, string>
      versions?: Record<string, { repository?: unknown }>
      repository?: unknown
    }
    const latest = body['dist-tags']?.latest
    const repo = (latest && body.versions?.[latest]?.repository) || body.repository
    if (typeof repo === 'string') return repo || null
    if (repo && typeof repo === 'object' && 'url' in repo) {
      const url = (repo as { url?: unknown }).url
      return typeof url === 'string' && url.trim() ? url : null
    }
    return null
  } catch {
    return undefined
  }
}

/**
 * Does an npm package's declared repository point at the server's own repo?
 *
 * npm also accepts the `owner/repo` and `github:owner/repo` shorthands for
 * `repository`, so both are expanded to a github.com URL before comparing.
 * Only `host/owner/repo` is compared: a stored `github_url` can carry a
 * `/tree/main/pkg` subpath or a `#readme` fragment, and those name the same repo.
 */
export function npmRepoMatchesGithub(npmRepoUrl: string | null | undefined, githubUrl: string | null): boolean {
  if (!npmRepoUrl || !githubUrl) return false
  const expanded = npmRepoUrl.trim()
    .replace(/^github:/i, 'https://github.com/')
    .replace(/^([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
  const a = repoKey(expanded)
  return a !== null && a === repoKey(githubUrl)
}
