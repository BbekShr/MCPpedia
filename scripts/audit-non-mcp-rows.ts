/**
 * Audit: which catalog rows would the discovery bot refuse to admit today?
 *
 * READ-ONLY. It connects with the public anon key (the one the website ships
 * to browsers), issues only SELECTs, and writes two local files. It cannot
 * change a row and has no --apply mode; the cleanup is the maintainer's call.
 *
 * Why it exists: bots/discover.ts inserted its npm, PyPI and GitHub search hits
 * with no MCP check at all until 2026-04-04. Rows from before that were never
 * re-examined, so Babel plugins sat in the catalog with scores up to 90. This
 * applies the bot's own rule (bots/lib/mcp-admission.ts) to every bot-discovered
 * row. Registry imports and manual submissions are out of scope: something
 * other than a keyword search vouched for those.
 *
 * Two tiers, and only the first goes into the SQL:
 *   confirmed  bot-npm / bot-pypi. The rule reads the same name and description
 *              the bot read, so a failure is a row the bot would refuse today.
 *   review     bot-github. The bot admitted these on repository topics, which
 *              are not stored. A failure means no evidence survives in the row,
 *              and the list includes real servers (kubectl-ai, mempalace).
 *
 * Run:
 *   npx tsx scripts/audit-non-mcp-rows.ts
 *
 * Output:
 *   stdout                      counts by source / state / score band, top rows
 *   data/non-mcp-audit.jsonl    every failing row with its tier, highest score first
 *   data/non-mcp-audit.sql      cleanup statements for the confirmed tier, NOT run
 *
 * Egress: two passes so the long `description` column is fetched only for the
 * rows that fail on their short columns. About 8 MB against the 5 GB plan cap.
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import fs from 'fs'
import path from 'path'
import { createClient } from '@supabase/supabase-js'

import { fetchAllRows } from '../bots/lib/supabase'
import { judgeStoredRow } from '../bots/lib/mcp-admission'

const BOT_SOURCES = ['bot-npm', 'bot-pypi', 'bot-github']
/** The admission filter landed in commit 1119e4a on this date. */
const FILTER_ADDED = '2026-04-04'

const url = process.env.NEON_DATA_API_URL || process.env.NEXT_PUBLIC_NEON_DATA_API_URL
const anonKey = process.env.NEXT_PUBLIC_NEON_ANON_KEY
if (!url || !anonKey) throw new Error('Missing NEXT_PUBLIC_NEON_DATA_API_URL or NEXT_PUBLIC_NEON_ANON_KEY')
const supabase = createClient(url, anonKey)

interface Row {
  id: string
  slug: string
  name: string | null
  tagline: string | null
  description?: string | null
  npm_package: string | null
  pip_package: string | null
  github_url: string | null
  tags: string[] | null
  registry_id: string | null
  source: string
  created_at: string
  is_archived: boolean | null
  score_total: number | null
  github_stars: number | null
  cve_count: number | null
}

const SHORT_COLUMNS =
  'id, slug, name, tagline, npm_package, pip_package, github_url, tags, registry_id, ' +
  'source, created_at, is_archived, score_total, github_stars, cve_count'

function bump(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1
}

function table(title: string, counts: Record<string, number>) {
  console.log(`\n${title}`)
  for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(6)}  ${k}`)
  }
}

async function main() {
  console.log('=== Non-MCP row audit (read-only) ===')

  // .order('id') is required by fetchAllRows: it pages by offset.
  const rows = await fetchAllRows<Row>(
    supabase.from('servers').select(SHORT_COLUMNS).in('source', BOT_SOURCES).order('id'),
  )
  console.log(`Scanned ${rows.length} bot-discovered rows (${BOT_SOURCES.join(', ')})`)

  // Pass 1: short columns. Pass 2: give the failures their description too.
  const suspects = rows.filter(r => !judgeStoredRow(r).admit)
  console.log(`${suspects.length} fail on short columns; fetching their descriptions`)

  const descriptions = new Map<string, string | null>()
  for (let i = 0; i < suspects.length; i += 200) {
    const ids = suspects.slice(i, i + 200).map(r => r.id)
    const { data, error } = await supabase.from('servers').select('id, description').in('id', ids)
    if (error) throw new Error(`description fetch failed at ${i}: ${error.message}`)
    for (const d of data ?? []) descriptions.set(d.id, d.description)
  }

  const failing = suspects
    .map(r => {
      // A row whose description could not be read is not judged without it.
      if (!descriptions.has(r.id)) throw new Error(`no description returned for ${r.slug}`)
      const full = { ...r, description: descriptions.get(r.id) }
      return { row: full, verdict: judgeStoredRow(full) }
    })
    .filter(x => !x.verdict.admit)
    .sort((a, b) => (b.row.score_total ?? 0) - (a.row.score_total ?? 0) || a.row.slug.localeCompare(b.row.slug))

  const tierOf = (r: Row) => (r.source === 'bot-github' ? 'review' : 'confirmed')
  const confirmed = failing.filter(x => tierOf(x.row) === 'confirmed')

  const byTier: Record<string, number> = {}
  const bySource: Record<string, number> = {}
  const byState: Record<string, number> = {}
  const byReason: Record<string, number> = {}
  const byBand: Record<string, number> = {}
  const byEra: Record<string, number> = {}
  let withCves = 0
  for (const { row, verdict } of failing) {
    bump(byTier, `${tierOf(row)}, ${row.is_archived ? 'archived' : 'active'}`)
    bump(bySource, row.source)
    bump(byState, row.is_archived ? 'archived' : 'active')
    bump(byReason, verdict.reason)
    bump(byEra, row.created_at < FILTER_ADDED ? `created before ${FILTER_ADDED} (no filter existed)` : `created on/after ${FILTER_ADDED}`)
    if (!row.is_archived) {
      const s = row.score_total ?? 0
      bump(byBand, s >= 80 ? 'active, score 80+' : s >= 50 ? 'active, score 50-79' : 'active, score <50')
    }
    if ((row.cve_count ?? 0) > 0) withCves++
  }

  console.log(`\nFAILING ROWS: ${failing.length} of ${rows.length}`)
  table('By tier (confirmed = npm/PyPI, in the SQL; review = GitHub, not in the SQL)', byTier)
  table('By source', bySource)
  table('By state', byState)
  table('By reason', byReason)
  table('By creation date', byEra)
  table('Active rows by score band', byBand)
  console.log(`\n  ${String(withCves).padStart(6)}  carry CVE advisories (counted sitewide even when archived)`)

  console.log('\nTop 40 active by score:')
  for (const { row } of failing.filter(x => !x.row.is_archived).slice(0, 40)) {
    console.log(
      `  ${tierOf(row).padEnd(9)} ` +
      `${String(row.score_total ?? 0).padStart(3)}  ${String(row.github_stars ?? 0).padStart(6)}★  ` +
      `${row.slug}  [${row.source}]  ${row.npm_package ?? row.pip_package ?? row.github_url ?? ''}`,
    )
  }

  const outDir = path.join(process.cwd(), 'data')
  fs.mkdirSync(outDir, { recursive: true })
  const jsonl = path.join(outDir, 'non-mcp-audit.jsonl')
  fs.writeFileSync(
    jsonl,
    failing.map(({ row, verdict }) => JSON.stringify({
      id: row.id, slug: row.slug, tier: tierOf(row), source: row.source, reason: verdict.reason,
      is_archived: !!row.is_archived, score_total: row.score_total, github_stars: row.github_stars,
      cve_count: row.cve_count, created_at: row.created_at, name: row.name, tagline: row.tagline,
      npm_package: row.npm_package, pip_package: row.pip_package, github_url: row.github_url,
    })).join('\n') + '\n',
  )

  const ids = confirmed.map(x => `  '${x.row.id}'`).join(',\n')
  const sql = path.join(outDir, 'non-mcp-audit.sql')
  fs.writeFileSync(sql, `-- Generated ${new Date().toISOString()} by scripts/audit-non-mcp-rows.ts. NOT RUN.
-- ${confirmed.length} npm/PyPI-discovered rows the discovery bot would refuse today (the
-- "confirmed" tier; the ${failing.length - confirmed.length} bot-github "review" rows are NOT in here).
-- Review data/non-mcp-audit.jsonl first and delete from the list below any row
-- you want to keep.
--
-- Archiving alone is not enough: archived rows stay in the compute-scores
-- rotation, their /s/<slug> pages still render, and their advisories still
-- count in home_stats.open_cves, /security and the homepage feed. Deleting is
-- the option that removes them; the admission rule stops discover re-adding them.

begin;

create temp table non_mcp_ids (id uuid primary key) on commit drop;
insert into non_mcp_ids (id) values
${confirmed.map(x => `  ('${x.row.id}')`).join(',\n')};

-- Guard: every id must still be a bot-discovered, non-registry row.
do $$
begin
  if exists (
    select 1 from servers s join non_mcp_ids n using (id)
    where s.source not in ('bot-npm', 'bot-pypi') or s.registry_id is not null
  ) then
    raise exception 'list contains a row that is no longer bot-discovered; regenerate it';
  end if;
end $$;

-- comparisons.winner_id is the one FK to servers without ON DELETE CASCADE.
update comparisons set winner_id = null where winner_id in (select id from non_mcp_ids);

-- Every other child table (security_advisories included) cascades.
delete from servers where id in (select id from non_mcp_ids);

-- "DELETE n" above must read ${confirmed.length} and this must read 0. This file ends in
-- COMMIT, so run it statement by statement and type ROLLBACK instead if either
-- number is off.
select count(*) as remaining from servers where id in (select id from non_mcp_ids);

commit;

-- ALTERNATIVE (reversible, but see the note above on why it is partial):
-- update servers set is_archived = true, health_status = 'archived' where id in (
-- ${ids.replace(/\n/g, '\n-- ')}
-- );
-- delete from security_advisories where server_id in ( ...same ids... );
`)

  console.log(`\nWrote ${path.relative(process.cwd(), jsonl)} and ${path.relative(process.cwd(), sql)} (nothing was changed)`)
}

main().catch(err => { console.error(err); process.exit(1) })
