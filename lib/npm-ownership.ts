/**
 * Does an npm package plausibly belong to the repo a server points at?
 *
 * `servers.npm_package` is scraped from README install lines, and a large share
 * of the catalog carries a package that is somebody else's: 391 active rows
 * claim `skills`, nine claim `vercel`, twenty-one claim the official
 * `@modelcontextprotocol/server-filesystem`. Every one of them inherits that
 * package's weekly downloads, so any ranking on `npm_weekly_downloads` is a
 * ranking of mis-scrapes. The denylist and the 5M ceiling in
 * lib/npm-package-denylist.ts only bounded the damage, and the ceiling also hid
 * the real leader (`@playwright/mcp`, ~9.7M/week).
 *
 * This is the name-level corroboration: the package and the repo must name the
 * same project. It needs no network call, so the homepage can apply it at
 * render time and the metadata bot can use it to let a real server through the
 * denylist and the ceiling.
 */

interface Repo {
  owner: string
  repo: string
}

function parseRepo(githubUrl: string | null | undefined): Repo | null {
  if (!githubUrl) return null
  const m = githubUrl.toLowerCase().match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/)
  if (!m) return null
  return { owner: m[1], repo: m[2].replace(/\.git$/, '') }
}

/** Shortest name we accept for a prefix match; below this it is noise. */
const MIN_PREFIX_LENGTH = 5

export function npmPackageBelongsToRepo(
  npmPackage: string | null | undefined,
  githubUrl: string | null | undefined,
): boolean {
  const parsed = parseRepo(githubUrl)
  if (!npmPackage || !parsed) return false
  const pkg = npmPackage.toLowerCase()
  const { owner, repo } = parsed

  if (pkg.startsWith('@')) {
    const [scopeRaw, base] = pkg.slice(1).split('/')
    if (!scopeRaw || !base) return false
    return (
      // @upstash/context7-mcp in upstash/context7
      scopeRaw === owner ||
      scopeRaw === owner.replace(/-/g, '') ||
      // @notionhq/notion-mcp-server in makenotion/notion-mcp-server
      base === repo ||
      // @playwright/mcp in microsoft/playwright-mcp
      `${scopeRaw}-${base}` === repo
    )
  }

  if (pkg === repo) return true
  // firecrawl-mcp in firecrawl/firecrawl-mcp-server. Prefix only, and only for
  // a hyphenated name: a single generic word (`skills`, `serve`, `vercel`) is a
  // prefix of far too many unrelated repos (`skills-mcp`, `vercel-ai-mcp`).
  const [shorter, longer] = pkg.length <= repo.length ? [pkg, repo] : [repo, pkg]
  return (
    shorter.length >= MIN_PREFIX_LENGTH && shorter.includes('-') && longer.startsWith(shorter)
  )
}

/** PEP 503: case-insensitive, and runs of `-`, `_` and `.` are one separator. */
export function normalizePipName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

/**
 * The PyPI counterpart. `pip_package` is scraped off the same README install
 * lines, so it carries the same mis-scrapes (several unrelated rows claim
 * `mcp-server-git`). PyPI has no scopes, so the only name-level evidence is the
 * repo name itself: equal after PEP 503 normalization, or the hyphenated-prefix
 * rule above. A package published from a monorepo under a different name is
 * therefore NOT corroborated — unverifiable here, and callers treat it as such.
 */
export function pipPackageBelongsToRepo(
  pipPackage: string | null | undefined,
  githubUrl: string | null | undefined,
): boolean {
  const parsed = parseRepo(githubUrl)
  if (!pipPackage || !parsed) return false
  const pkg = normalizePipName(pipPackage)
  const repo = normalizePipName(parsed.repo)
  if (pkg === repo) return true
  const [shorter, longer] = pkg.length <= repo.length ? [pkg, repo] : [repo, pkg]
  return (
    shorter.length >= MIN_PREFIX_LENGTH && shorter.includes('-') && longer.startsWith(shorter)
  )
}

/**
 * Is this an MCP package at all? Ownership alone lets through libraries that
 * legitimately live in the repo a row points at (`color-space`, `n8n`,
 * `firebase-tools`) but are not MCP servers.
 */
export function looksLikeMcpPackage(
  npmPackage: string | null | undefined,
  githubUrl: string | null | undefined,
): boolean {
  const parsed = parseRepo(githubUrl)
  const pkg = (npmPackage ?? '').toLowerCase()
  return (
    pkg.includes('mcp') ||
    pkg.startsWith('@modelcontextprotocol/') ||
    (parsed?.repo.includes('mcp') ?? false)
  )
}

interface RankCandidate {
  slug: string
  npm_package: string | null
  github_url: string | null
  npm_weekly_downloads: number
}

/**
 * The homepage leaderboard: rows whose package is their own, one row per
 * package. `rows` must already be ordered by downloads, highest first.
 */
export function rankByOwnDownloads<T extends RankCandidate>(rows: T[], count: number): T[] {
  const seen = new Set<string>()
  const ranked: T[] = []
  for (const row of rows) {
    const pkg = row.npm_package?.toLowerCase()
    if (!pkg || seen.has(pkg)) continue
    if (!npmPackageBelongsToRepo(pkg, row.github_url)) continue
    if (!looksLikeMcpPackage(pkg, row.github_url)) continue
    seen.add(pkg)
    ranked.push(row)
    if (ranked.length === count) break
  }
  return ranked
}
