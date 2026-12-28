/**
 * Metadata Updater — refreshes GitHub stars, downloads, health status.
 * Runs daily via GitHub Actions.
 */

import { config } from 'dotenv'
import {
  decideStarAttribution,
  fetchNpmRepositoryDirectory,
  repoKey,
} from './lib/star-attribution'
config({ path: '.env.local' })

import { createAdminClient } from './lib/supabase'
import { BotRun } from './lib/bot-run'
import { getRepo } from './lib/github'
import { revalidatePaths } from './lib/revalidate'
import { hasAdoption } from '../lib/seo'
import { fetchNpmDownloads } from '../lib/npm'
import { isDeniedNpmPackage, isImplausibleDownloadCount } from '../lib/npm-package-denylist'
import { npmPackageBelongsToRepo } from '../lib/npm-ownership'

const supabase = createAdminClient('bot-update-metadata')

/** Changed pages to collect before asking the site to rebuild them. */
const REVALIDATE_BATCH = 10

function computeHealth(pushedAt: string | null, archived: boolean): string {
  if (archived) return 'archived'
  if (!pushedAt) return 'unknown'
  const daysSince = (Date.now() - new Date(pushedAt).getTime()) / (1000 * 60 * 60 * 24)
  if (daysSince < 30) return 'active'
  if (daysSince < 90) return 'maintained'
  if (daysSince < 365) return 'stale'
  return 'abandoned'
}

function parseGitHubUrl(url: string): { owner: string; repo: string } | null {
  const match = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)/)
  if (!match) return null
  return { owner: match[1], repo: match[2].replace(/\.git$/, '') }
}

async function main() {
  const run = await BotRun.start('update-metadata')
  try {
  console.log('=== MCPpedia Metadata Updater ===')
  console.log(new Date().toISOString())

  // Supabase returns max 1000 rows by default — paginate to get all
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const servers: any[] = []
  let page = 0
  const PAGE_SIZE = 1000
  while (true) {
    const { data: batch, error: batchError } = await supabase
      .from('servers')
      .select('id, slug, github_url, github_stars, npm_package, npm_weekly_downloads, is_archived, license')
      .not('github_url', 'is', null)
      // Stalest-first, not id-first: this loop does not reliably finish in one
      // run (GitHub-hosted runners hard-cap a job at 6h, and the catalog has
      // grown past what a 6h sequential sweep — one GitHub + one npm fetch per
      // server, rate-limited — can cover; verified against prod: 27k/31k
      // servers with a github_url had health_checked_at = NULL because every
      // run restarted from the same id and never got past the first ~13k).
      // Ordering by staleness means a run that gets killed partway still made
      // real progress: tomorrow's run picks up the servers today's run didn't
      // reach, instead of re-doing the same head of the table forever.
      // `id` breaks ties (many rows share health_checked_at = NULL) and keeps
      // paging deterministic — without a unique sort key, rows shifting
      // between page fetches silently drop servers from the day's refresh.
      .order('health_checked_at', { ascending: true, nullsFirst: true })
      .order('id', { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)

    if (batchError) {
      await run.fail(`Failed to fetch servers: ${batchError.message}`)
      throw new Error(batchError.message)
    }
    if (!batch || batch.length === 0) break
    servers.push(...batch)
    if (batch.length < PAGE_SIZE) break
    page++
  }

  if (servers.length === 0) {
    await run.fail('No servers found')
    throw new Error('No servers found')
  }

  console.log(`Updating metadata for ${servers.length} servers...`)

  // Census of how many servers resolve to each repo. A repo claimed by several
  // servers cannot have its star count assigned to any one of them — see
  // lib/star-attribution.ts. Built from the batch already in memory, so this
  // costs no extra queries.
  //
  // Archived rows are excluded: a duplicate merge (bots/detect-duplicates.ts)
  // archives the losing row but never clears its github_url, so an active
  // server's permanent post-merge state is sharing a URL with its own archived
  // duplicate. Counting that as a second claimant would zero the active row's
  // real stars every single day. Verified against prod: 696 active servers
  // with github_stars > 0 share a github_url with >=1 archived row (largest:
  // chrome-devtools-mcp at 50,197 stars) — this is not a hypothetical case.
  const serversPerRepo = new Map<string, number>()
  for (const s of servers) {
    if (s.is_archived) continue
    // owner/repo, not the full url: a `/tree/<branch>/<path>` url names the same
    // repo as the bare one, and keying on the full url gave each monorepo
    // package its own entry and a count of 1.
    const key = repoKey(s.github_url)
    if (key) serversPerRepo.set(key, (serversPerRepo.get(key) || 0) + 1)
  }
  const sharedRepos = [...serversPerRepo.values()].filter(n => n > 1).length
  console.log(`  ${sharedRepos} repo(s) back more than one server — their stars will not be attributed`)

  let starsWithheld = 0

  let updated = 0
  const crossedFloor: string[] = []
  let errors = 0

  for (const server of servers) {
    try {
    const parsed = parseGitHubUrl(server.github_url)
    if (!parsed) continue

    const repo = await getRepo(parsed.owner, parsed.repo)
    if (!repo) {
      console.warn(`  Could not fetch ${server.slug}`)
      errors++
      continue
    }

    // Fetch npm downloads if applicable. Toolchain names are skipped: a row
    // whose npm_package is still `pnpm` (extract-install-info clears these,
    // but it may not have run yet) would otherwise be credited with pnpm's
    // ~177M weekly downloads and take over the homepage trending list.
    //
    // A package that names this server's own repo is exempt from both guards.
    // They exist to catch a package scraped off someone else's README line, and
    // they were also zeroing the two most-installed servers in the catalog:
    // `chrome-devtools-mcp` (denylisted because other rows mis-claim it) and
    // `@playwright/mcp` (~9.7M/wk, over the ceiling).
    let downloads = 0
    let npmFailed = false
    const ownPackage = npmPackageBelongsToRepo(server.npm_package, server.github_url)
    if (server.npm_package && (ownPackage || !isDeniedNpmPackage(server.npm_package))) {
      // No answer from npm is not zero downloads: keep what we had.
      const fetched = await fetchNpmDownloads(server.npm_package)
      npmFailed = fetched === null
      downloads = fetched ?? server.npm_weekly_downloads ?? 0
      // A figure this large did not come from this server: the package name was
      // scraped off a README's tooling line. Store 0 rather than the number,
      // so the row cannot rank on it even before extract-install-info clears
      // the bad name, and log it so the misses are visible.
      if (!ownPackage && isImplausibleDownloadCount(downloads)) {
        console.warn(
          `  ${server.slug}: ignoring ${downloads.toLocaleString()}/wk from "${server.npm_package}" (implausible, package is almost certainly not this server's)`
        )
        downloads = 0
      }
    }

    // Auto-archive: no commit in 2+ years AND 0 stars AND 0 downloads
    const daysSinceCommit = repo.pushed_at
      ? (Date.now() - new Date(repo.pushed_at).getTime()) / (1000 * 60 * 60 * 24)
      : Infinity
    const shouldAutoArchive = repo.archived || (
      daysSinceCommit > 730 && repo.stargazers_count === 0 && downloads === 0 && !npmFailed
    )

    // Only archive forward — never unarchive here. Otherwise we clobber
    // manual archives (e.g. duplicate merges) whenever the upstream GitHub
    // repo looks healthy. Admins can unarchive via /admin if needed.
    // Only credit the repo's stars when this server IS the repo. An npm package
    // living in a monorepo subdirectory, or a repo backing several catalog
    // entries, inherits a following it did not earn — and that following is
    // worth up to 5 maintenance points and a slot on the trending list.
    const npmDirectory = server.npm_package
      ? await fetchNpmRepositoryDirectory(server.npm_package, server.github_url)
      : null
    const attribution = decideStarAttribution({
      npmDirectory,
      githubUrl: server.github_url,
      serversSharingRepo: serversPerRepo.get(repoKey(server.github_url) || '') ?? 1,
    })
    if (!attribution.attribute && repo.stargazers_count > 0) {
      starsWithheld++
      console.log(`  ${server.slug}: withholding ${repo.stargazers_count} stars (${attribution.reason})`)
    }

    const newStars = attribution.attribute ? repo.stargazers_count : 0
    // Archiving counts on its own: it also hides servers that a person vouched
    // for, which have no adoption to lose.
    const newlyArchived = shouldAutoArchive && !server.is_archived
    const crossed = newlyArchived || hasAdoption(server) !== hasAdoption({
      ...server,
      github_stars: newStars,
      npm_weekly_downloads: downloads,
    })

    const updates: Record<string, unknown> = {
      github_stars: newStars,
      github_last_commit: repo.pushed_at,
      github_open_issues: repo.open_issues_count,
      health_status: computeHealth(repo.pushed_at, server.is_archived || shouldAutoArchive),
      health_checked_at: new Date().toISOString(),
      npm_weekly_downloads: downloads,
    }
    if (shouldAutoArchive) updates.is_archived = true

    // Backfill the license. Only discover.ts ever sets it, so servers that
    // arrived through sync-registry (the registry payload has no license
    // field) keep license = null forever and lose 3 security points for a
    // repo that is in fact licensed. Fill a NULL only — never overwrite a
    // value someone curated, and skip NOASSERTION since scoring treats it
    // as no license anyway.
    if (!server.license && repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION') {
      updates.license = repo.license.spdx_id
    }

    const { error: updateError } = await supabase
      .from('servers')
      .update(updates)
      .eq('id', server.id)

    if (updateError) {
      console.error(`  Error updating ${server.slug}: ${updateError.message}`)
      errors++
    } else {
      updated++
      // Pages whose indexability just changed must not keep an old robots tag.
      // Sent as we go: this run usually hits the 6h job limit before its end.
      if (crossed) crossedFloor.push(`/s/${server.slug}`)
      if (crossedFloor.length >= REVALIDATE_BATCH) await revalidatePaths(crossedFloor.splice(0))
    }

    // Rate limit
    await new Promise(r => setTimeout(r, 200))
    } catch (err) {
      console.error(`  Exception for ${server.slug}: ${String(err).slice(0, 100)}`)
      errors++
    }
  }

  run.addProcessed(servers.length)
  run.addUpdated(updated)
  await revalidatePaths(crossedFloor)

  run.setSummary({ updated, errors, starsWithheld })
  console.log(`\nDone. Updated: ${updated}, Errors: ${errors}, Stars withheld: ${starsWithheld}`)

  // A run that updated ZERO servers while erroring on some is NOT a success — it
  // means every GitHub fetch failed (e.g. an expired/invalid BOT_GITHUB_TOKEN or
  // a GitHub outage). Without this guard the job reports green while silently
  // freezing the whole site's stars/last-commit/health for days. Fail loudly so
  // the scheduled run turns red and someone rotates the token.
  if (updated === 0 && errors > 0) {
    throw new Error(
      `Every server failed to update (0 updated, ${errors} errors) — likely an expired/invalid BOT_GITHUB_TOKEN or a GitHub outage`
    )
  }

  await run.finish()
  } catch (err) {
    await run.fail(String(err))
    throw err
  }
}

main().catch(console.error)
