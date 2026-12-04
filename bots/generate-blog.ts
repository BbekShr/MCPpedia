/**
 * Blog Generator — auto-generates blog posts from MCPpedia data.
 * Three schedules, one post type each, and each can decide to publish nothing:
 *   weekly (Tuesday)        the weekly issue: one server worth trying, what to
 *                           patch, one catalog finding (lib/weekly-issue.ts).
 *                           No eligible pick means no post that week.
 *   daily  --security-only  an alert for new critical/high advisories on
 *                           servers people run.
 *   monthly --study         a data study: one question answered from the
 *                           catalog, written from a fact sheet and rejected by
 *                           lib/fact-check.ts if it states any other number.
 *
 * Both workflows run --prepare, hand the prompt to the Claude Code action, then
 * --finalize. --render builds the same planned article from the templates in
 * lib/blog-templates.ts with no model and no credential; the workflows use it
 * as the fallback when the model step writes nothing.
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import fs from 'fs'
import path from 'path'
import { createAdminClient } from './lib/supabase'
import { BotRun } from './lib/bot-run'
import { renderArticle } from './lib/blog-templates'
import { MAX_JOBS, DEFAULT_MODEL, modelForType } from './lib/blog-planning'
import { validateSpec } from 'mayacharts'
import { pickStudy, renderMethod, type FactSheet, type StudyCounts, type StudyRecord } from './lib/data-study'
import { factCheck } from './lib/fact-check'
import {
  ALERT_MAX_ADVISORIES,
  ALERT_MIN_STARS,
  PICK_MEMORY,
  PICK_MIN_SCORE,
  PICK_MIN_STARS,
  PICK_MIN_TOOLS,
  buildPatchDigest,
  pickFinding,
  rankPicks,
  selectAlertAdvisories,
  splitTrailingMeta,
  summarizeTools,
  type AdvisoryInput,
  type CatalogCounts,
  type Finding,
  type PatchDigest,
} from './lib/weekly-issue'

const supabase = createAdminClient('bot-generate-blog')
const blogDir = path.join(process.cwd(), 'content', 'blog')
const metaPath = path.join(blogDir, '.meta.json')

// ---------- Types ----------

interface ArticlePlan {
  type: 'weekly-roundup' | 'security-alert' | 'data-study'
  data: Record<string, unknown>
  prompt: string
}

interface Meta {
  lastRoundupDate: string | null
  lastSpotlightSlugs: string[]
  lastCategoryDeepDive: string | null
  lastCategoryDeepDiveDate: string | null
  lastSeoTopicIndex: number
  publishedSeoTopics: string[]
  // CVE/advisory keys we've already written a security-alert post about, so the
  // daily --security-only run doesn't regenerate a near-duplicate article every
  // day a CVE stays inside the 7-day lookback window. Bounded in main().
  publishedCveIds: string[]
  // Lead picks of past weekly issues, newest first. rankPicks bars the most
  // recent PICK_MEMORY of them from leading again, so the weekly cannot open on
  // the same server week after week the way the old roundup did.
  weeklyPickSlugs: string[]
  // Key of the catalog finding the last weekly issue ran, for rotation.
  lastFindingKey: string | null
  // Data studies: the last one run (for rotation) and each study's headline
  // number when it last ran (a repeat must have moved to be worth publishing).
  lastStudyKey: string | null
  studyHistory: Record<string, StudyRecord>
}

// ---------- Helpers ----------

function loadMeta(): Meta {
  const defaults: Meta = {
    lastRoundupDate: null,
    lastSpotlightSlugs: [],
    lastCategoryDeepDive: null,
    lastCategoryDeepDiveDate: null,
    lastSeoTopicIndex: -1,
    publishedSeoTopics: [],
    publishedCveIds: [],
    weeklyPickSlugs: [],
    lastFindingKey: null,
    lastStudyKey: null,
    studyHistory: {},
  }
  if (!fs.existsSync(metaPath)) return defaults
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(metaPath, 'utf-8')) }
  } catch {
    return defaults
  }
}

function saveMeta(meta: Meta) {
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))
}

function toSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

function todayStr(): string {
  return new Date().toISOString().split('T')[0]
}

function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString()
}

async function callClaude(
  systemPrompt: string,
  userPrompt: string,
  model: string = DEFAULT_MODEL,
): Promise<string> {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
  if (!ANTHROPIC_API_KEY) throw new Error('Missing ANTHROPIC_API_KEY')

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Claude API error ${res.status}: ${body}`)
  }

  const data = await res.json()
  return data.content?.[0]?.text || ''
}

// ---------- Data Gathering ----------

async function getTrendingServers() {
  const { data } = await supabase
    .from('servers')
    .select('slug, name, tagline, github_stars, tags, score_total, categories, tool_count, cve_count, github_url')
    .eq('is_archived', false)
    .not('tags', 'is', null)
    .order('github_stars', { ascending: false })
    .limit(500)

  if (!data) return []

  return data
    .filter(s => s.tags?.some((t: string) => t.startsWith('trending:')))
    .map(s => {
      const trendTag = s.tags.find((t: string) => t.startsWith('trending:'))
      const gain = trendTag ? parseInt(trendTag.split(':')[1], 10) : 0
      return { ...s, starGain: gain }
    })
    .sort((a, b) => b.starGain - a.starGain)
    .slice(0, 15)
}

/**
 * Advisories worth alerting on — windowed on DISCOVERY time, not publish time.
 *
 * `published_at` is OSV's date, which is only a proxy for "new to us" while
 * every server is rescanned every day or two. compute-scores now rotates the
 * fleet on a staleness window, so a CVE published the morning after a server's
 * scan isn't seen until that server comes round again — by which point its
 * `published_at` can already be older than this cutoff and the alert would be
 * silently dropped, exactly when it matters most. `created_at` is the row's
 * insert time, i.e. the moment MCPpedia learned about it.
 */
async function getSecurityAlerts() {
  const { data, error } = await supabase
    .from('security_advisories')
    // `!inner` so the adoption floor below filters advisory rows, not just the
    // embedded server: the limit is then spent only on rows that can qualify.
    .select('id, cve_id, severity, title, description, published_at, server_id, servers!inner(slug, name, github_stars, is_archived)')
    .gte('created_at', daysAgo(7))
    .in('severity', ['critical', 'high'])
    .eq('servers.is_archived', false)
    .gte('servers.github_stars', ALERT_MIN_STARS)
    .order('published_at', { ascending: false })
    .limit(500)
  if (error) console.error('getSecurityAlerts error:', error.message)
  // Uncapped on purpose: the planner removes already-published advisories
  // first and caps afterwards. selectAlertAdvisories stays the authority on
  // the floor; the query filter only keeps the fetch small.
  return selectAlertAdvisories(data || [])
}

/** Stable key for an advisory: prefer the CVE id, fall back to the row id. */
function alertKey(a: { id: string; cve_id?: string | null }): string {
  return a.cve_id || a.id
}

// ---------- Weekly issue data ----------

/** Servers added in the last 30 days that already clear the pick floor. */
async function getRecentAdoptedServers() {
  const { data, error } = await supabase
    .from('servers')
    .select('slug, name, tagline, github_stars, score_total, categories, tool_count, cve_count, github_url')
    .gte('created_at', daysAgo(30))
    .eq('is_archived', false)
    .gte('github_stars', PICK_MIN_STARS)
    .gte('tool_count', PICK_MIN_TOOLS)
    .gte('score_total', PICK_MIN_SCORE)
    .order('github_stars', { ascending: false })
    .limit(20)
  if (error) console.error('getRecentAdoptedServers error:', error.message)
  // starGain lives in the trending tag; a server here on recency has none.
  return (data || []).map(s => ({ ...s, starGain: 0 }))
}

/**
 * Everything the writer needs about the (at most three) chosen servers. Tools
 * are trimmed to name + short description before they leave this function —
 * the raw arrays carry input schemas and are far too large for a prompt.
 */
async function getPickDetails(slugs: string[]) {
  const { data, error } = await supabase
    .from('servers')
    .select('slug, name, tagline, description, categories, github_stars, github_url, github_last_commit, license, score_total, score_security, score_maintenance, score_documentation, score_efficiency, score_compatibility, tool_count, tools, transport, compatible_clients, install_configs, requires_api_key, npm_package, pip_package, cve_count')
    .in('slug', slugs)
  if (error) console.error('getPickDetails error:', error.message)
  return (data || []).map(s => ({ ...s, tools: summarizeTools(s.tools) }))
}

/**
 * The week's critical/high advisories, windowed on discovery time for the same
 * reason getSecurityAlerts is. No description column: the digest only needs
 * titles, and a week can be several hundred rows.
 */
async function getWeekAdvisories(): Promise<AdvisoryInput[]> {
  const { data, error } = await supabase
    .from('security_advisories')
    .select('id, cve_id, severity, title, fixed_version, servers(slug, name, github_stars, is_archived)')
    .gte('created_at', daysAgo(7))
    .in('severity', ['critical', 'high'])
    .limit(500)
  if (error) console.error('getWeekAdvisories error:', error.message)
  return (data || []) as AdvisoryInput[]
}

/** Head-only counts behind the catalog finding. Six cheap count queries. */
async function getCatalogCounts(): Promise<CatalogCounts> {
  const active = () => supabase.from('servers').select('id', { count: 'exact', head: true }).eq('is_archived', false)
  const [total, newThisWeek, newScore80, newStars50, withTools, noRepo] = await Promise.all([
    active(),
    active().gte('created_at', daysAgo(7)),
    active().gte('created_at', daysAgo(7)).gte('score_total', 80),
    active().gte('created_at', daysAgo(7)).gte('github_stars', 50),
    active().gte('tool_count', 1),
    active().is('github_url', null),
  ])
  return {
    total: total.count || 0,
    newThisWeek: newThisWeek.count || 0,
    newScore80: newScore80.count || 0,
    newStars50: newStars50.count || 0,
    withTools: withTools.count || 0,
    noRepo: noRepo.count || 0,
  }
}

interface WeeklyIssueData {
  pick: Record<string, unknown> & { slug: string }
  runnersUp: Array<Record<string, unknown> & { slug: string }>
  patchItems: PatchDigest['items']
  patchTotals: PatchDigest['totals']
  finding: Finding | null
  stats: { totalServers: number; newThisWeek: number }
}

/**
 * Assemble the weekly issue, or null when no server clears the pick floor.
 * Skipping a week is the right outcome there: the whole point of the format is
 * that the lead recommendation is one a reader could act on.
 */
async function getWeeklyIssueData(meta: Meta): Promise<WeeklyIssueData | null> {
  const [trending, recent] = await Promise.all([getTrendingServers(), getRecentAdoptedServers()])
  const ranked = rankPicks(trending, recent, meta.weeklyPickSlugs)
  if (ranked.length === 0) {
    console.log('  Weekly issue: no eligible pick this week — skipping.')
    return null
  }

  const [details, advisories, counts] = await Promise.all([
    getPickDetails(ranked.map(s => s.slug)),
    getWeekAdvisories(),
    getCatalogCounts(),
  ])

  // Re-attach starGain (it lives in a tag, not a column) and keep ranked order.
  const detailed = ranked
    .map(r => {
      const d = details.find(x => x.slug === r.slug)
      return d ? { ...d, starGain: r.starGain || 0 } : null
    })
    .filter((s): s is NonNullable<typeof s> => s !== null)
  if (detailed.length === 0) return null

  const digest = buildPatchDigest(advisories)
  return {
    pick: detailed[0],
    // Runners-up get a sentence each; their tool lists are not needed.
    runnersUp: detailed.slice(1).map(s => ({ ...s, tools: [] })),
    patchItems: digest.items,
    patchTotals: digest.totals,
    finding: pickFinding(counts, meta.lastFindingKey),
    stats: { totalServers: counts.total, newThisWeek: counts.newThisWeek },
  }
}

// ---------- Data study counts ----------

/**
 * Every number a data study can cite, as head-only count queries plus one small
 * read of daily_metrics. No server rows are downloaded.
 */
async function getStudyCounts(): Promise<StudyCounts> {
  const active = () => supabase.from('servers').select('id', { count: 'exact', head: true }).eq('is_archived', false)
  const openAdvisories = (severity: string) =>
    supabase
      .from('security_advisories')
      .select('id, servers!inner(is_archived)', { count: 'exact', head: true })
      .eq('status', 'open')
      .eq('severity', severity)
      .eq('servers.is_archived', false)

  const queries = {
    total: active(),
    withRepo: active().not('github_url', 'is', null),
    noRepoRemote: active().is('github_url', null).not('remote_url', 'is', null),
    stars1: active().gte('github_stars', 1),
    stars10: active().gte('github_stars', 10),
    stars100: active().gte('github_stars', 100),
    stars1000: active().gte('github_stars', 1000),
    stars10000: active().gte('github_stars', 10000),
    score80: active().gte('score_total', 80),
    score80UnderStars10: active().gte('score_total', 80).lt('github_stars', 10),
    stars100ScoreUnder50: active().gte('github_stars', 100).lt('score_total', 50),
    stars10Commit30: active().gte('github_stars', 10).gte('github_last_commit', daysAgo(30)),
    stars10Commit90: active().gte('github_stars', 10).gte('github_last_commit', daysAgo(90)),
    // "Quiet" is counted with lt(), never as total minus active: lt() skips a
    // NULL commit date, so an undated server is not reported as abandoned.
    stars10Quiet90: active().gte('github_stars', 10).lt('github_last_commit', daysAgo(90)),
    stars10Quiet365: active().gte('github_stars', 10).lt('github_last_commit', daysAgo(365)),
    stars10NoCommitDate: active().gte('github_stars', 10).is('github_last_commit', null),
    stars100Commit90: active().gte('github_stars', 100).gte('github_last_commit', daysAgo(90)),
    stars100Quiet90: active().gte('github_stars', 100).lt('github_last_commit', daysAgo(90)),
    stars10WithAdvisories: active().gte('github_stars', 10).gt('cve_count', 0),
    stars10WithAdvisoriesQuiet90: active().gte('github_stars', 10).gt('cve_count', 0).lt('github_last_commit', daysAgo(90)),
    added30: active().gte('created_at', daysAgo(30)),
    added30Stars10: active().gte('created_at', daysAgo(30)).gte('github_stars', 10),
    withAdvisories: active().gt('cve_count', 0),
    withAdvisoriesStars100: active().gt('cve_count', 0).gte('github_stars', 100),
    openCritical: openAdvisories('critical'),
    openHigh: openAdvisories('high'),
    openMedium: openAdvisories('medium'),
    openLow: openAdvisories('low'),
  }
  const keys = Object.keys(queries) as Array<keyof typeof queries>
  const results = await Promise.all(keys.map(k => queries[k]))

  const counts = {} as Record<keyof typeof queries, number>
  keys.forEach((k, i) => {
    const { count, error } = results[i]
    // A failed count must not become a published zero.
    if (error || count === null) throw new Error(`study count "${k}" failed: ${error?.message ?? 'no count returned'}`)
    counts[k] = count
  })

  const { data: history, error: historyError } = await supabase
    .from('daily_metrics')
    .select('snapshot_date, total_servers')
    // Newest first, then reversed: with ascending order the row cap would one
    // day cut off the most recent months instead of the oldest.
    .order('snapshot_date', { ascending: false })
    .limit(1000)
  if (historyError) throw new Error(`study history failed: ${historyError.message}`)

  return {
    ...counts,
    history: (history || []).map(r => ({ date: String(r.snapshot_date), total: Number(r.total_servers) || 0 })).reverse(),
  }
}

// ---------- CLI Flags ----------

const securityOnly = process.argv.includes('--security-only')
// --study: the monthly data study, and only that. Like alerts, it is planned in
// its own mode so it never competes with the weekly for a slot.
const studyOnly = process.argv.includes('--study')
// The daily security workflow no longer calls the Anthropic API directly.
// Instead it runs in two passes around the Claude Code GitHub Action (which
// bills a Claude subscription via CLAUDE_CODE_OAUTH_TOKEN instead of metered
// API credits):
//   --prepare   query Supabase, dedup CVEs, and if there's something to write,
//               emit a prompt file for the action to consume. No model call.
//   --finalize  turn the article text the action produced back into a proper
//               MDX file + update .meta.json. No model call.
// The deterministic parts (slug, frontmatter, CVE bookkeeping) stay in TS; only
// the prose generation moves to the subscription-backed action in between.
const modeLabel = securityOnly ? 'security-only, ' : studyOnly ? 'study, ' : ''
const prepareMode = process.argv.includes('--prepare')
const finalizeMode = process.argv.includes('--finalize')
// --render: plan exactly as the model-backed modes do, then fill each article
// from a template instead of a model. This is what the schedules run.
//
// The blog was generated by the Claude Code action, billed to a Claude
// subscription via CLAUDE_CODE_OAUTH_TOKEN. On 2026-06-25 that token began
// returning `authentication_error: Invalid bearer token`; every scheduled run
// since died in under two seconds having produced nothing, and two token
// refreshes did not change it. Nine weeks of silence from one expiring
// credential is the failure mode worth designing out, so the scheduled path now
// has no credential in it at all.
const renderMode = process.argv.includes('--render')

// Scratch files exchanged with the Claude Code action, one set per planned
// article (job-0, job-1, ...). These live outside content/blog/ so the
// workflow's `git add content/blog/` never commits them.
const WORK_DIR = process.env.BLOG_WORK_DIR || path.join(process.cwd(), 'blog-work')
const jobPath = (i: number) => path.join(WORK_DIR, `job-${i}.json`)
const promptPath = (i: number) => path.join(WORK_DIR, `prompt-${i}.txt`)
const outputPath = (i: number) => path.join(WORK_DIR, `output-${i}.md`)

// A planned article, persisted between --prepare and --finalize. `data` is the
// same ArticlePlan.data used to build frontmatter/meta, round-tripped through
// JSON — enough for buildArticleFromResponse and the meta bookkeeping.
interface BlogJob {
  type: ArticlePlan['type']
  data: Record<string, unknown>
}

/** Append a `key=value` line to $GITHUB_OUTPUT so later workflow steps can gate on it. */
function setStepOutput(key: string, value: string) {
  const file = process.env.GITHUB_OUTPUT
  if (file) fs.appendFileSync(file, `${key}=${value}\n`)
}

// ---------- Article Planning ----------

async function planArticles(meta: Meta): Promise<ArticlePlan[]> {
  const plans: ArticlePlan[] = []
  const today = todayStr()

  // Security alerts belong to the daily --security-only run, and only to it.
  // They used to be planned here on every run at top priority; with MAX_JOBS at
  // 1 that meant any Tuesday with a fresh advisory spent the week's only slot
  // on an alert and the weekly never ran (2026-12-02). The daily run publishes
  // the same alert half an hour later either way.
  if (securityOnly) {
    // Dedup against advisories we've already covered, so the daily run doesn't
    // republish the same CVE every day it sits in the 7-day lookback window —
    // that was both a cost sink and a source of near-duplicate posts.
    const alerts = await getSecurityAlerts()
    const newAlerts = alerts
      .filter(a => !meta.publishedCveIds.includes(alertKey(a)))
      .slice(0, ALERT_MAX_ADVISORIES)
    if (newAlerts.length > 0) {
      plans.push({
        type: 'security-alert',
        data: { alerts: newAlerts },
        prompt: buildSecurityAlertPrompt(newAlerts),
      })
    }
    return plans
  }

  if (studyOnly) {
    const sheet = pickStudy(await getStudyCounts(), today, meta.studyHistory, meta.lastStudyKey)
    if (!sheet) {
      console.log('  Data study: no study has anything new to say — skipping.')
      return plans
    }
    // A chart spec that mayaCharts would refuse must stop the run here, not in
    // a reader's browser.
    for (const chart of sheet.charts) validateSpec(chart.spec as never)
    plans.push({ type: 'data-study', data: { sheet }, prompt: buildStudyPrompt(sheet) })
    return plans
  }

  // The weekly issue (once per week), or nothing. This used to fall through to
  // a spotlight of the highest-scored new server, a trending list, an SEO guide
  // or a category roundup whenever no server cleared the pick floor. Those were
  // the posts nobody read: a week with no pick now publishes no post.
  // Priority 1: the weekly issue (once per week). The category key stays
  // 'weekly-roundup' — the blog index, post page and OG image all key off it.
  const hasRoundupThisWeek = meta.lastRoundupDate && daysBetween(meta.lastRoundupDate, today) < 6
  if (!hasRoundupThisWeek) {
    const issue = await getWeeklyIssueData(meta)
    if (issue) {
      plans.push({
        type: 'weekly-roundup',
        data: { ...issue },
        prompt: buildWeeklyIssuePrompt(issue),
      })
    }
  }

  // Return at most MAX_JOBS
  return plans.slice(0, MAX_JOBS)
}

function daysBetween(dateA: string, dateB: string): number {
  return Math.abs(new Date(dateA).getTime() - new Date(dateB).getTime()) / (1000 * 60 * 60 * 24)
}

// ---------- Prompt Builders ----------

// The voice every post is written in. The earlier prompt asked for a "sharp,
// opinionated editor", em dashes and a closing "provocation", and got exactly
// the prose readers have learned to skip.
const VOICE = `VOICE:
- Write as the person who runs MCPpedia, in the first person, to a developer who uses MCP servers. Plain words. Say what the data shows, what you think it means, and where you are unsure.
- Open with the finding or the recommendation itself. No scene-setting, no "In this article".
- Short paragraphs. One idea each.
- State opinions as opinions ("I think", "I would"). Admit what the data cannot show.
- No em dashes. No rhetorical questions. No "X isn't just Y, it's Z". No hype words (game-changer, revolution, exploding, unlock, supercharge). No bold for emphasis except a term being defined.
- Do not end on a slogan. End on the one thing the reader should do or check.`

const SYSTEM_PROMPT = `You are a senior technical editor for MCPpedia, a catalog of MCP (Model Context Protocol) servers.
Write a blog post in MDX format (Markdown + JSX components). Do NOT include frontmatter — that's handled separately.

${VOICE}

CUSTOM COMPONENTS (each one must carry information, never decoration):
- <KeyFindings> with a short bullet list inside — place it once, directly after the opening paragraph: the three things a reader should leave with, each a full sentence with its number.
- <Callout type="tip|info|warning|fire">Important aside</Callout> — for something the reader must act on. At most one per article.
- <ScoreBreakdown><ScoreRow label="Security" points="30" description="..." />...</ScoreBreakdown> — for score analysis
- <StatGrid><Stat value="150+" label="New Servers" detail="This week" />...</StatGrid> — for stat highlights
- IMPORTANT: All component props must be strings (points="30" not points={30})
- Do not use <PullQuote> or <SectionLabel>, and do not put horizontal rules between sections.

FORMATTING RULES:
- Every claim must be backed by the data provided. Do not invent features, stats, or capabilities.
- Use specific numbers: star counts, tool counts, scores, percentages.
- Link to MCPpedia server pages using [ServerName](/s/server-slug).
- Use ## for major sections, ### for subsections. Never use #.
- Numbered lists (### 1. Title) for ranked items or sequential trends.
- Bullet lists for feature lists and summaries.

Also return a JSON block at the very end of your response (after the article) with this exact format:
\`\`\`json
{"title": "A plain title under 80 chars that states the finding or names the subject", "description": "One sentence summary under 160 chars", "hook": "One or two plain sentences for social sharing that state the most useful fact in the article, with its number. No teasing, no questions."}
\`\`\``

function buildWeeklyIssuePrompt(issue: WeeklyIssueData): string {
  return `Write this week's MCPpedia WEEKLY ISSUE (700-1000 words).

The reader is a developer who already uses MCP servers with Claude, Cursor or a similar client. They do not want a list of what was published this week. They want to know one thing worth installing, whether anything they run needs patching, and one thing they did not know. Write for that person: say what you think, and say why.

The servers below were chosen in code on adoption signals (GitHub stars, more than one tool, score, no recorded advisories). Do not swap in other servers.

STRUCTURE — three parts, in this order:

1. THE PICK — "## " heading naming the server and what it is for.
   - Open the article here, with what this server lets you do that you could not easily do before. No ecosystem preamble.
   - Explain what it does. Where the tool list is trustworthy (see the rules below), name 3-5 tools and what each is for.
   - Say who should install it and who should skip it. A recommendation with no "skip it if" is an advert.
   - Include one <ServerCardMini slug="..." name="..." score="..." tools="..." /> for it.
   - If INSTALL CONFIG is present, show it in a \`\`\`json code block, copied exactly. If it is absent, link to the server page for setup instead. Never write a config yourself.
   - Then a short "### Also worth a look" with one or two sentences on each RUNNER-UP, linked.

2. WHAT TO PATCH — "## " heading.
   - Lead with the totals, then the servers in PATCH ITEMS. They are ordered by how widely used the server is.
   - For each: the server (linked), how many advisories, the worst one in plain words, and the fixed version if one is given.
   - If a server has many advisories that all name a dependency (Pillow, cryptography, uv), say so in one line rather than listing them.
   - If PATCH ITEMS is empty, say in two sentences that no critical or high advisories landed on active servers this week, and move on.

3. ONE NUMBER — "## " heading.
   - Present FINDING.statement. You may rephrase it, but every number must appear exactly as given and you must not change what was counted.
   - Add two or three sentences on what it means for someone choosing a server. Mark opinion as opinion.
   - Use one <StatGrid> with a single <Stat value="..." label="..." /> built from FINDING.value and FINDING.label.

RULES FOR THIS ARTICLE:
- The tool list is scraped from the server's README and is often wrong: document headings ("Installation", "Troubleshooting") and stray words from prose ("hands", "unknown", "refuses") get stored as tool names. Name a tool only if its name and description read like a real callable tool. If most of the list looks scraped, name no tools at all and describe the server from its tagline and description instead. Use tool_count for the number of tools, never the length of the list.
- Do not describe a capability that is not in the data.
- starGain is stars gained in the last 7 days. It is 0 for servers that are recent rather than trending; do not mention it when it is 0.
- Do not call a server "new" unless the data says so. Do not state download counts.
- Do not mention how many servers were added this week outside of part 3.
- The title must name the pick. Never use "MCP Weekly" followed by counts.
- End on a single sentence telling the reader the one thing to do this week.

THE PICK:
${JSON.stringify({ ...issue.pick, install_configs: undefined }, null, 2)}

INSTALL CONFIG (copy exactly, or omit if empty):
${JSON.stringify(issue.pick.install_configs ?? null, null, 2)}

RUNNERS-UP:
${JSON.stringify(issue.runnersUp.map(s => ({ ...s, install_configs: undefined, tools: undefined, description: undefined })), null, 2)}

PATCH TOTALS (critical and high advisories recorded in the last 7 days, active servers only):
${JSON.stringify(issue.patchTotals, null, 2)}

PATCH ITEMS:
${JSON.stringify(issue.patchItems, null, 2)}

FINDING:
${JSON.stringify(issue.finding, null, 2)}

Write the article now.`
}

/**
 * Data studies get their own instructions: the fact sheet is the whole source,
 * and bots/lib/fact-check.ts enforces it after the writer is done.
 */
const STUDY_SYSTEM_PROMPT = `You are writing a data study for the MCPpedia blog. MCPpedia is a catalog of MCP (Model Context Protocol) servers.
Write the post in MDX (Markdown plus the components below). Do NOT include frontmatter.

${VOICE}

THE NUMBERS RULE — a script checks this and a draft that breaks it is not published:
- Use only numbers that appear in the FACT SHEET. Copy them exactly, with thousands separators (80,183) and percentages as given (5.3%).
- Never round, estimate or combine numbers. No "about 80,000", no "nearly half", no sums or differences you worked out. If the sheet does not state it, you cannot say it.
- Write numbers above ten as digits, never as words.
- A percentage must be a percentage in the sheet, and a plain number must be a plain number in the sheet. Never turn one into the other.
- A threshold from the sheet's wording (90 days, 10 or more stars, 80 points) may be repeated only in the sheet's own words up to its unit (days, stars, points): write "100 or more stars", not "100 or more GitHub stars". It is not a result: never write it as a percentage or attach it to a different thing.
- Whole numbers from 0 to 10 are free for ordinary counting, but not as a percentage, a ratio ("9 in 10", "9 of 10") or a multiple ("3x").
- No URLs. Link only to pages on this site, by path.
- Dates: only dates that appear in the sheet, written in full (4 December 2026).
- The rule covers the title, description and hook too.

STRUCTURE:
1. One opening paragraph that answers the QUESTION with the headline number.
2. <KeyFindings> containing a bullet list of three findings, each a full sentence with its number. Exactly one <KeyFindings> block.
3. Two to four "## " sections. Each makes one point from the facts and says what it means for someone choosing or running an MCP server.
4. Place every chart from the sheet once, where it supports the text, as <Chart id="chart-id" /> on its own line. You may only reference chart ids listed in the sheet. Never describe a chart spec.
5. A closing "## " section on what a reader should do with this.

DO NOT:
- Write a method, sources or limitations section. One is appended automatically from the sheet. You may mention a limit in passing where it changes how a number should be read.
- Name any individual server, company or person. The sheet has none.
- Use curly braces, HTML tags, images, tables of numbers you assembled, or any component other than <KeyFindings>, <Chart> and <Callout type="info|warning">.

Length: 500 to 800 words.

End with a JSON block in exactly this format:
\`\`\`json
{"title": "A plain title under 80 chars that states the finding", "description": "One sentence summary under 160 chars", "hook": "One or two plain sentences stating the most useful fact, with its number."}
\`\`\``

function buildStudyPrompt(sheet: FactSheet): string {
  return `QUESTION: ${sheet.question}

FACT SHEET (counted on ${sheet.asOf}; these are the only numbers you may use):
${sheet.facts.map(f => `- ${f.value.toLocaleString('en-US')}${f.unit === 'percent' ? '%' : ''} — ${f.label}`).join('\n')}

CHARTS (place each once with <Chart id="..." />):
${sheet.charts.map(c => `- id "${c.id}" (${c.title}): ${c.caption}`).join('\n')}

LIMITS OF THIS DATA (appended to the post automatically; let them temper your claims):
${sheet.limits.map(l => `- ${l}`).join('\n')}

Write the article now.`
}

const systemPromptFor = (type: ArticlePlan['type']) => (type === 'data-study' ? STUDY_SYSTEM_PROMPT : SYSTEM_PROMPT)

function buildSecurityAlertPrompt(alerts: unknown[]): string {
  return `Write a SECURITY ALERT article (400-600 words) about recent security advisories affecting MCP servers.

SECURITY ADVISORIES:
${JSON.stringify(alerts, null, 2)}

Write the article now. For each advisory, explain the severity, what's affected, and what users should do. Link to affected server pages on MCPpedia.`
}

async function generateArticle(plan: ArticlePlan): Promise<{ slug: string; content: string; featuredServers: string[] } | null> {
  const model = modelForType(plan.type)
  console.log(`  Generating ${plan.type} article (${model})...`)

  const response = await callClaude(systemPromptFor(plan.type), plan.prompt, model)
  return buildArticleFromResponse(response, plan)
}

/**
 * Post-process a raw model response into a ready-to-write MDX article. Split out
 * of generateArticle so the security workflow's --finalize pass — where the
 * prose comes from the Claude Code action rather than callClaude — reuses the
 * exact same slug/frontmatter assembly instead of duplicating it.
 */
function buildArticleFromResponse(
  response: string,
  plan: Pick<ArticlePlan, 'type' | 'data'>,
): { slug: string; content: string; featuredServers: string[] } | null {
  // Title/description/hook come from the LAST ```json block — an article may
  // carry json code blocks of its own (the weekly issue's install config).
  const { body: articleBody, meta: parsed } = splitTrailingMeta(response)
  let title = `MCP Ecosystem Update — ${todayStr()}`
  let description = 'Latest updates from the MCP ecosystem.'
  let hook = ''

  if (parsed) {
    title = (typeof parsed.title === 'string' && parsed.title) || title
    description = (typeof parsed.description === 'string' && parsed.description) || description
    hook = (typeof parsed.hook === 'string' && parsed.hook) || ''
  }

  if (articleBody.length < 200) {
    console.error('  Article too short, skipping')
    return null
  }

  // A data study is published only if every number in it is in its fact sheet.
  // There is no fallback: a draft that fails is dropped and the run goes red.
  let body = articleBody
  let chartsLine: string[] = []
  if (plan.type === 'data-study') {
    const sheet = plan.data.sheet as FactSheet
    const check = factCheck(articleBody, sheet, [title, description, hook])
    if (!check.ok) {
      console.error(`  Fact check failed, not publishing:\n   - ${check.errors.join('\n   - ')}`)
      return null
    }
    body = `${articleBody}\n\n${renderMethod(sheet)}`
    const charts = Object.fromEntries(sheet.charts.map(c => [c.id, { title: c.title, caption: c.caption, spec: c.spec }]))
    // JSON is valid YAML, so the specs ride in frontmatter on one line.
    chartsLine = [`charts: ${JSON.stringify(charts)}`]
  }

  // Extract featured server slugs from data
  const featuredServers = extractServerSlugs(plan.data)

  const slug = `${todayStr()}-${toSlug(title)}`

  const frontmatter = [
    '---',
    // JSON.stringify, not a hand-rolled quote escape: a JSON string is a valid
    // YAML double-quoted scalar, and it also escapes the backslash and newline
    // that a model-written title could use to break out of the value.
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    `hook: ${JSON.stringify(hook)}`,
    `date: "${todayStr()}"`,
    `tags: ${JSON.stringify(getTagsForType(plan.type))}`,
    // The site has no data-study category; "Deep Dive" is the closest label.
    `category: "${plan.type === 'data-study' ? 'category-deep-dive' : plan.type}"`,
    `featuredServers: ${JSON.stringify(featuredServers.slice(0, 10))}`,
    ...chartsLine,
    '---',
    '',
  ].join('\n')

  return { slug, content: frontmatter + body + '\n', featuredServers }
}

function extractServerSlugs(data: Record<string, unknown>): string[] {
  const slugs: string[] = []
  const extract = (obj: unknown) => {
    if (Array.isArray(obj)) {
      obj.forEach(item => {
        if (item && typeof item === 'object' && 'slug' in item) {
          slugs.push(item.slug as string)
        }
      })
    } else if (obj && typeof obj === 'object' && 'slug' in obj) {
      slugs.push((obj as Record<string, unknown>).slug as string)
    }
  }
  Object.values(data).forEach(extract)
  return [...new Set(slugs)]
}

function getTagsForType(type: string): string[] {
  const tagMap: Record<string, string[]> = {
    'weekly-roundup': ['weekly', 'server-pick', 'security'],
    'security-alert': ['security', 'cve', 'advisory'],
    'data-study': ['ecosystem', 'data', 'analysis'],
  }
  return tagMap[type] || ['mcp']
}

/**
 * Write the finished article to disk and record its side effects in meta, so
 * the next run doesn't regenerate the same roundup/spotlight/CVE. Shared by the
 * direct generation path (runFull) and the subscription --finalize path, which
 * both arrive here with an assembled article + its plan.
 */
function writeArticleAndUpdateMeta(
  result: { slug: string; content: string; featuredServers: string[] },
  plan: Pick<ArticlePlan, 'type' | 'data'>,
  meta: Meta,
): void {
  const filePath = path.join(blogDir, `${result.slug}.mdx`)
  fs.writeFileSync(filePath, result.content)
  console.log(`  Written: ${result.slug}.mdx`)

  // Update meta — only after a successful write, so a failed article doesn't
  // mark its topic/CVEs as "published".
  if (plan.type === 'weekly-roundup') {
    meta.lastRoundupDate = todayStr()
    const pick = plan.data.pick as { slug?: string } | undefined
    if (pick?.slug) {
      meta.weeklyPickSlugs = [pick.slug, ...meta.weeklyPickSlugs.filter(s => s !== pick.slug)].slice(0, PICK_MEMORY)
    }
    const finding = plan.data.finding as Finding | null | undefined
    if (finding?.key) meta.lastFindingKey = finding.key
  }
  if (plan.type === 'data-study') {
    const sheet = plan.data.sheet as FactSheet
    meta.lastStudyKey = sheet.key
    meta.studyHistory = { ...meta.studyHistory, [sheet.key]: { date: todayStr(), headline: sheet.headline } }
  }
  if (plan.type === 'security-alert') {
    const covered = (plan.data.alerts as Array<{ id: string; cve_id?: string | null }>) || []
    // Keep the most recent ~200 keys — enough to cover the 7-day window many
    // times over without growing .meta.json unbounded.
    meta.publishedCveIds = [...covered.map(alertKey), ...meta.publishedCveIds].slice(0, 200)
  }
}

// ---------- Prepare / finalize (subscription-backed generation) ----------
//
// Instead of calling the Anthropic API directly, prepare emits one prompt file
// per planned article; the Claude Code action (billed to a Claude subscription)
// writes each article to output-<i>.md; finalize turns those back into MDX. The
// deterministic planning/slug/frontmatter/meta work stays here in TS.

/**
 * Build the prompt file the Claude Code action consumes for job `i`. We fold
 * SYSTEM_PROMPT into the user turn (the action supplies its own Claude Code
 * system prompt) and append an explicit instruction to Write the finished
 * article to output-<i>.md — that file, not stdout, is how the prose comes back.
 */
function writeJobPrompt(i: number, plan: ArticlePlan) {
  const relOutput = path.relative(process.cwd(), outputPath(i))
  const combined = [
    systemPromptFor(plan.type),
    '',
    '========================================',
    '',
    plan.prompt,
    '',
    '========================================',
    '',
    `When the article is complete, use the Write tool to save it — including the trailing \`\`\`json metadata block described above — to the file: ${relOutput}`,
    'Write that file and nothing else. Do not create or modify any other file, and do not print the article to stdout. The saved file is the only deliverable.',
  ].join('\n')
  fs.writeFileSync(promptPath(i), combined)
}

/**
 * --prepare: plan the article(s) and emit a prompt + job file for each. Sets the
 * `job_count` and `model_<i>` step outputs the workflow uses to fan out the
 * Claude Code action. No model call happens here.
 */
async function runPrepare() {
  console.log(`=== MCPpedia Blog Generator (${modeLabel}prepare) ===`)
  console.log(new Date().toISOString())

  fs.mkdirSync(WORK_DIR, { recursive: true })
  const meta = loadMeta()
  const plans = (await planArticles(meta)).slice(0, MAX_JOBS)

  if (plans.length === 0) {
    console.log('Nothing to generate — no new alerts / insufficient data.')
    setStepOutput('job_count', '0')
    const run = await BotRun.start('generate-blog')
    run.setSummary({ mode: 'prepare', jobCount: 0 })
    await run.finish()
    return
  }

  plans.forEach((plan, i) => {
    const job: BlogJob = { type: plan.type, data: plan.data }
    fs.writeFileSync(jobPath(i), JSON.stringify(job, null, 2))
    writeJobPrompt(i, plan)
    setStepOutput(`model_${i}`, modelForType(plan.type))
    console.log(`  job ${i}: ${plan.type} (${modelForType(plan.type)}) -> ${promptPath(i)}`)
  })
  setStepOutput('job_count', String(plans.length))
  console.log(`Prepared ${plans.length} job(s): ${plans.map(p => p.type).join(', ')}`)
}

/**
 * --finalize: for each prepared job, read the article the Claude Code action
 * wrote to output-<i>.md, assemble it into MDX, and apply its meta side effects.
 * Fails the job only if nothing at all was produced.
 */
async function runFinalize() {
  console.log(`=== MCPpedia Blog Generator (${modeLabel}finalize) ===`)
  console.log(new Date().toISOString())

  const run = await BotRun.start('generate-blog')
  try {
    const meta = loadMeta()
    let written = 0
    const errors: string[] = []

    for (let i = 0; i < MAX_JOBS; i++) {
      if (!fs.existsSync(jobPath(i))) continue
      run.addProcessed(1)

      if (!fs.existsSync(outputPath(i))) {
        const msg = `job ${i}: no generated output at ${outputPath(i)} — the Claude Code step produced nothing`
        console.error(`  ${msg}`)
        errors.push(msg)
        continue
      }

      const job = JSON.parse(fs.readFileSync(jobPath(i), 'utf-8')) as BlogJob
      const response = fs.readFileSync(outputPath(i), 'utf-8')
      const plan = { type: job.type, data: job.data }
      const article = buildArticleFromResponse(response, plan)
      if (!article) {
        const msg = `job ${i} (${job.type}): generated article was empty or too short`
        console.error(`  ${msg}`)
        errors.push(msg)
        continue
      }

      writeArticleAndUpdateMeta(article, plan, meta)
      run.addUpdated(1)
      written++
    }

    saveMeta(meta)

    // The workflow reads this to decide whether to fall back to --render. It is
    // set on every path, including the failure path below, because "the model
    // step produced nothing" is exactly when the fallback has to fire.
    setStepOutput('written', String(written))

    if (written === 0) {
      // Jobs existed but none produced a usable article — surface as a failure
      // so the workflow's commit step (also gated on job_count) isn't relied on
      // to silently no-op.
      run.setSummary({ mode: 'finalize', written, errors })
      await run.fail(errors.length ? `All job(s) failed: ${errors.join('; ')}` : 'No prepared jobs to finalize')
      return
    }

    run.setSummary({ mode: 'finalize', written, errors })
    await run.finish()
    console.log(`\nDone. ${written} article(s) written${errors.length ? `, ${errors.length} failed (non-fatal)` : ''}.`)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Finalize failed:', msg)
    setStepOutput('written', '0')
    await run.fail(msg)
    process.exit(1)
  }
}

/**
 * --render: plan the article(s), then build each one from a template instead of
 * a model, and write it exactly as the other paths do.
 *
 * The templates emit the same body-plus-```json shape the model was prompted
 * for, so this reuses buildArticleFromResponse and writeArticleAndUpdateMeta
 * unchanged — slug, frontmatter and the .meta.json dedup bookkeeping are the
 * same code that shipped every previous post.
 */
async function runRender() {
  console.log(`=== MCPpedia Blog Generator (${modeLabel}render) ===`)
  console.log(new Date().toISOString())

  const run = await BotRun.start('generate-blog')

  try {
    const meta = loadMeta()
    const plans = (await planArticles(meta)).slice(0, MAX_JOBS)

    if (plans.length === 0) {
      console.log('Nothing to render — no new alerts / insufficient data.')
      run.setSummary({ mode: 'render', written: 0, reason: 'insufficient data' })
      await run.finish()
      return
    }

    console.log(`Planning ${plans.length} article(s): ${plans.map(p => p.type).join(', ')}`)
    run.addProcessed(plans.length)

    let written = 0
    const errors: string[] = []

    for (const plan of plans) {
      const response = renderArticle(plan.type, plan.data)
      if (!response) {
        // The planner thought there was enough data and the template disagreed
        // (too few rows to rank, an advisory with no server attached). Not fatal
        // on its own — a sibling article may still be publishable.
        const msg = `${plan.type}: template produced no article from the planned data`
        console.error(`  ${msg}`)
        errors.push(msg)
        continue
      }

      const article = buildArticleFromResponse(response, plan)
      if (!article) {
        const msg = `${plan.type}: rendered article was empty or too short`
        console.error(`  ${msg}`)
        errors.push(msg)
        continue
      }

      writeArticleAndUpdateMeta(article, plan, meta)
      run.addUpdated(1)
      written++
    }

    saveMeta(meta)

    if (written === 0) {
      // Nothing written and the workflow's commit step will find nothing to
      // push. Surface it rather than exiting green on an empty run.
      run.setSummary({ mode: 'render', written, errors })
      await run.fail(
        errors.length
          ? `All ${errors.length} planned article(s) failed to render: ${errors.join('; ')}`
          : 'No articles rendered',
      )
      return
    }

    run.setSummary({ mode: 'render', articles: plans.map(p => p.type), written, errors })
    await run.finish()
    console.log(`\nDone. ${written} article(s) written${errors.length ? `, ${errors.length} skipped` : ''}.`)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Render failed:', msg)
    await run.fail(msg)
    process.exit(1)
  }
}

// ---------- Main ----------

async function main() {
  // Ensure blog directory exists for every mode.
  if (!fs.existsSync(blogDir)) {
    fs.mkdirSync(blogDir, { recursive: true })
  }

  if (renderMode) return runRender()
  if (prepareMode) return runPrepare()
  if (finalizeMode) return runFinalize()
  return runFull()
}

/** Full generation path: plan, call the Anthropic API directly, write + commit. */
async function runFull() {
  console.log(`=== MCPpedia Blog Generator${securityOnly ? ' (security-only)' : studyOnly ? ' (study)' : ''} ===`)
  console.log(new Date().toISOString())

  const run = await BotRun.start('generate-blog')

  try {
    const meta = loadMeta()
    const plans = await planArticles(meta)

    if (plans.length === 0) {
      console.log('No articles to generate — insufficient data this week.')
      run.setSummary({ reason: 'insufficient data' })
      await run.finish()
      return
    }

    console.log(`Planning ${plans.length} article(s): ${plans.map(p => p.type).join(', ')}`)
    run.addProcessed(plans.length)

    let written = 0
    const errors: string[] = []

    for (const plan of plans) {
      try {
        const result = await generateArticle(plan)
        if (!result) continue

        writeArticleAndUpdateMeta(result, plan, meta)
        run.addUpdated(1)
        written++
      } catch (err) {
        // One article failing (e.g. a 529 overload on the 2nd of 2) must NOT
        // sink the whole run — the articles that DID write should still be
        // committed and published. Log it and move on; the run is only marked
        // failed below if nothing at all was produced.
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`  Article (${plan.type}) failed: ${msg}`)
        errors.push(`${plan.type}: ${msg}`)
      }

      // Rate limit between articles
      await new Promise(r => setTimeout(r, 2000))
    }

    saveMeta(meta)

    if (written === 0 && errors.length > 0) {
      // Produced nothing and hit real errors — surface it as a failure. No files
      // were written, so the workflow's commit step finds nothing to push: a
      // genuine failure, not the old "emails failed but the post is live" case.
      run.setSummary({ written, errors })
      await run.fail(`All ${errors.length} planned article(s) failed: ${errors.join('; ')}`)
      return
    }

    run.setSummary({ articles: plans.map(p => p.type), written, errors })
    await run.finish()
    console.log(`\nDone. ${written}/${plans.length} article(s) written${errors.length ? `, ${errors.length} failed (non-fatal)` : ''}.`)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('Failed:', msg)
    await run.fail(msg)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
