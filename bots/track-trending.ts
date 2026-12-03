/**
 * Trending Tracker — finds servers that gained the most stars recently.
 * Compares current stars to previous snapshot stored in github_stars.
 * Stores weekly star gain for homepage "Trending" section.
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import { createAdminClient } from './lib/supabase'
import { BotRun } from './lib/bot-run'
import { getRepo } from './lib/github'
import { crossesIndexFloor, revalidatePaths } from './lib/revalidate'
import { staleTrendingIds, stripTrendingTags } from './lib/trending'

const supabase = createAdminClient('bot-track-trending')

function parseGitHubUrl(url: string): { owner: string; repo: string } | null {
  const match = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)/)
  if (!match) return null
  return { owner: match[1], repo: match[2].replace(/\.git$/, '') }
}

async function main() {
  const run = await BotRun.start('track-trending')
  try {
    console.log('=== MCPpedia Trending Tracker ===')
    console.log(new Date().toISOString())

    // Get servers with GitHub URLs, sorted by current stars
    const { data: servers } = await supabase
      .from('servers')
      .select('id, slug, github_url, github_stars, tags')
      .not('github_url', 'is', null)
      .eq('is_archived', false)
      .gt('github_stars', 0)
      .order('github_stars', { ascending: false })
      .limit(500) // Check top 500 by stars

    if (!servers) {
      await run.fail('No servers returned')
      throw new Error('No servers returned')
    }

    console.log(`Checking ${servers.length} servers for star changes...\n`)
    run.addProcessed(servers.length)

    // Which rows the last run tagged. There is no way to ask PostgREST for
    // "rows with a tag starting `trending:`", so each run records the ids it
    // tagged in its bot_runs summary and the next run reads them back.
    const { data: lastRun } = await supabase
      .from('bot_runs')
      .select('summary')
      .eq('bot_name', 'track-trending')
      .not('summary->tagged_ids', 'is', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const taggedIds: string[] = []

    const trending: Array<{ slug: string; name: string; gain: number; current: number }> = []
    const crossedFloor: string[] = []

    for (const server of servers) {
      const parsed = parseGitHubUrl(server.github_url)
      if (!parsed) continue

      const repo = await getRepo(parsed.owner, parsed.repo)
      if (!repo) continue

      const previousStars = server.github_stars || 0
      const currentStars = repo.stargazers_count
      const gain = currentStars - previousStars
      if (crossesIndexFloor(previousStars, currentStars)) crossedFloor.push(`/s/${server.slug}`)

      // Always update star count; also update trending tag
      const tags = stripTrendingTags(server.tags)
      if (gain >= 10) {
        tags.push(`trending:${gain}`)
        taggedIds.push(server.id)
        // Recorded as we go, so a run that dies partway still tells the next
        // one what it tagged (fail() writes the summary too).
        run.setSummary({ tagged_ids: taggedIds })
      }

      await supabase.from('servers').update({
        github_stars: currentStars,
        tags,
      }).eq('id', server.id)

      if (gain > 0) {
        trending.push({ slug: server.slug, name: server.slug, gain, current: currentStars })
        run.addUpdated()
      }

      await new Promise(r => setTimeout(r, 150))
    }

    // Untag what the last run tagged and this run never looked at.
    const stale = staleTrendingIds(lastRun?.summary?.tagged_ids, servers.map(s => s.id))
    let untagged = 0
    for (const id of stale) {
      const { data: row } = await supabase.from('servers').select('tags').eq('id', id).maybeSingle()
      if (!row) continue
      const tags = stripTrendingTags(row.tags)
      if (tags.length === (row.tags || []).length) continue
      const { error } = await supabase.from('servers').update({ tags }).eq('id', id)
      if (!error) untagged++
    }
    console.log(`Cleared ${untagged} stale trending tag(s)\n`)

    // Pages whose indexability just changed must not keep a 30-day-old robots tag.
    await revalidatePaths(crossedFloor)

    // Sort by gain
    trending.sort((a, b) => b.gain - a.gain)

    console.log('Top trending:')
    trending.slice(0, 20).forEach((t, i) => {
      console.log(`  ${i + 1}. ${t.slug}: +${t.gain} stars (now ${t.current})`)
    })

    console.log(`\nDone. ${trending.length} servers gained stars.`)
    run.setSummary({ trending: trending.length, tagged_ids: taggedIds, untagged })
    await run.finish()
  } catch (err) {
    await run.fail(String(err))
    throw err
  }
}

main().catch(e => { console.error(e); process.exit(1) })
