/**
 * Blog Generator — auto-generates blog posts from MCPpedia data.
 * Runs weekly (Tuesday) via GitHub Actions and produces 1 MDX article per run:
 * the weekly issue (one server worth trying, what to patch, one catalog
 * finding — selection logic in lib/weekly-issue.ts).
 * Also runs daily in --security-only mode to publish urgent CVE alerts. Alerts
 * are planned ONLY in that mode, so they can never take the weekly's slot.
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

const CATEGORIES = [
  'productivity', 'developer-tools', 'data', 'finance', 'ai-ml',
  'communication', 'cloud', 'security', 'analytics', 'design',
  'devops', 'education', 'entertainment', 'health', 'marketing', 'other',
]

// ---------- Types ----------

interface ArticlePlan {
  type: 'weekly-roundup' | 'server-spotlight' | 'security-alert' | 'trending' | 'category-deep-dive' | 'seo-guide'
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
}

// ---------- SEO Keyword Targets ----------
// These are high-intent search queries that MCPpedia should rank for.
// Each topic targets a specific keyword cluster and provides context for the article.

const SEO_TOPICS: Array<{
  keyword: string
  title: string
  intent: string
  angle: string
  dataNeeded: 'top-servers' | 'category' | 'ecosystem-stats' | 'security'
  category?: string
}> = [
  {
    keyword: 'how to use MCP with Claude Desktop',
    title: 'How to Use MCP Servers with Claude Desktop: Complete Setup Guide',
    intent: 'tutorial',
    angle: 'Step-by-step guide from zero to working MCP server. Cover installation, config file editing, testing, and troubleshooting. Recommend the 3 best beginner-friendly servers to start with.',
    dataNeeded: 'top-servers',
  },
  {
    keyword: 'best MCP servers 2026',
    title: 'The Best MCP Servers in 2026: Ranked by Security, Speed, and Reliability',
    intent: 'listicle',
    angle: 'Definitive ranking of the top 15 MCP servers based on MCPpedia scores. Group by use case. Include score breakdowns and install configs for each.',
    dataNeeded: 'top-servers',
  },
  {
    keyword: 'MCP vs API what is the difference',
    title: 'MCP vs APIs vs CLI: What\'s the Difference and When to Use Each',
    intent: 'explainer',
    angle: 'Technical comparison of MCP protocol vs REST/GraphQL APIs. Explain when MCP makes sense (AI-native tooling, Claude integration) vs when a regular API is better. Use real examples from MCPpedia data.',
    dataNeeded: 'ecosystem-stats',
  },
  {
    keyword: 'is MCP server safe security risks',
    title: 'Are MCP Servers Safe? Security Risks You Need to Know About',
    intent: 'security-guide',
    angle: 'Honest assessment of MCP security landscape using real CVE data. Cover tool poisoning, injection risks, and how to evaluate server safety. Link to MCPpedia scoring methodology.',
    dataNeeded: 'security',
  },
  {
    keyword: 'MCP server for coding programming',
    title: 'The 10 Best MCP Servers for Coding and Software Development',
    intent: 'listicle',
    angle: 'Curated list for developers: GitHub, databases, filesystem, testing, CI/CD. For each, explain what it does, score, and specific use cases where it shines.',
    dataNeeded: 'category',
    category: 'developer-tools',
  },
  {
    keyword: 'how to build MCP server',
    title: 'How to Build Your Own MCP Server: A Developer\'s Guide',
    intent: 'tutorial',
    angle: 'Guide for developers who want to create their own MCP server. Cover the protocol basics, SDK options, best practices from top-scoring servers, and how to get listed on MCPpedia.',
    dataNeeded: 'top-servers',
  },
  {
    keyword: 'Claude Desktop plugins tools extensions',
    title: 'Claude Desktop Plugins and Tools: The Complete Guide to MCP Servers',
    intent: 'explainer',
    angle: 'Explain that MCP servers ARE the plugin system for Claude Desktop. Cover how they work, where to find them (MCPpedia), how to install, and the top 10 most popular ones.',
    dataNeeded: 'top-servers',
  },
  {
    keyword: 'MCP server database SQL postgres',
    title: 'Best MCP Servers for Databases: Query SQL from Claude in Seconds',
    intent: 'listicle',
    angle: 'Compare all database MCP servers: Postgres, MySQL, SQLite, MongoDB, Redis, vector DBs. Score comparison, feature matrix, which to pick for what use case.',
    dataNeeded: 'category',
    category: 'data',
  },
  {
    keyword: 'MCP server Slack email productivity',
    title: 'Turn Claude into Your Productivity Assistant: Best MCP Servers for Slack, Email, and More',
    intent: 'listicle',
    angle: 'Cover the productivity stack: Slack, Gmail, Calendar, Notion, Linear, Todoist. How each server works, what it can do, setup tips, and security considerations.',
    dataNeeded: 'category',
    category: 'productivity',
  },
  {
    keyword: 'MCP server comparison which is best',
    title: 'How to Choose the Right MCP Server: A Framework for Comparing Options',
    intent: 'guide',
    angle: 'Teach readers the 5 dimensions of MCPpedia scoring and how to use them to pick servers. Walk through a real comparison using 2-3 server pairs. Link to the comparison tool.',
    dataNeeded: 'top-servers',
  },
  {
    keyword: 'AI coding tools 2026 best',
    title: 'AI Coding Tools in 2026: How MCP Servers Are Changing Development',
    intent: 'thought-piece',
    angle: 'MCP servers as the new category of AI dev tools. Cover the ecosystem size, growth trajectory, and why they matter. Feature the best dev-focused servers with real data.',
    dataNeeded: 'ecosystem-stats',
  },
  {
    keyword: 'MCP server GitHub integration',
    title: 'GitHub + Claude: The Best MCP Servers for GitHub Integration',
    intent: 'listicle',
    angle: 'Deep comparison of GitHub-related MCP servers. PR reviews, issue management, code search, repo management. Which has the best tools, best security score, and easiest setup.',
    dataNeeded: 'category',
    category: 'developer-tools',
  },
]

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

async function getTopServersInCategory(category: string) {
  const { data } = await supabase
    .from('servers')
    .select('slug, name, tagline, description, categories, github_stars, score_total, tools, score_security, score_maintenance')
    .contains('categories', [category])
    .eq('is_archived', false)
    .order('score_total', { ascending: false })
    .limit(10)
  return data || []
}

async function getHighestScoredNewServer(excludeSlugs: string[]) {
  const { data } = await supabase
    .from('servers')
    .select('slug, name, tagline, description, categories, github_stars, score_total, tools, resources, prompts, score_security, score_maintenance, score_documentation, score_efficiency, score_compatibility, github_url, npm_package, pip_package')
    .gte('created_at', daysAgo(14))
    .eq('is_archived', false)
    .order('score_total', { ascending: false })
    .limit(20)

  if (!data) return null
  return data.find(s => !excludeSlugs.includes(s.slug)) || data[0] || null
}

async function getEcosystemStats() {
  const { count: totalServers } = await supabase
    .from('servers')
    .select('id', { count: 'exact', head: true })
    .eq('is_archived', false)

  const { count: newThisWeek } = await supabase
    .from('servers')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', daysAgo(7))
    .eq('is_archived', false)

  return { totalServers: totalServers || 0, newThisWeek: newThisWeek || 0 }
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

// ---------- CLI Flags ----------

const securityOnly = process.argv.includes('--security-only')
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

  // Priority 3: Server spotlight
  if (plans.length < MAX_JOBS) {
    const spotlight = await getHighestScoredNewServer(meta.lastSpotlightSlugs)
    if (spotlight && spotlight.score_total > 30) {
      plans.push({
        type: 'server-spotlight',
        data: { server: spotlight },
        prompt: buildSpotlightPrompt(spotlight),
      })
    }
  }

  // Priority 4: Trending
  if (plans.length < MAX_JOBS) {
    const trending = await getTrendingServers()
    if (trending.length >= 5) {
      plans.push({
        type: 'trending',
        data: { trending },
        prompt: buildTrendingPrompt(trending),
      })
    }
  }

  // Priority 5: SEO-targeted guide (alternates with category deep dives)
  //
  // Skipped in --render mode. Every other article type is a ranking or a
  // breakdown — a shape a template fills honestly. SEO guides are tutorials and
  // explainers ("how to build an MCP server"), which a template can only pad
  // out; thin filler on a high-intent keyword is worse for the site than no
  // article. Those topics stay queued in .meta.json for the model-backed path.
  if (plans.length < MAX_JOBS && !renderMode) {
    const unpublishedTopics = SEO_TOPICS.filter(t => !meta.publishedSeoTopics.includes(t.keyword))
    if (unpublishedTopics.length > 0) {
      // Pick the next unpublished topic in order
      const topic = unpublishedTopics[0]
      const seoData: Record<string, unknown> = {}

      // Gather data based on what the topic needs
      if (topic.dataNeeded === 'top-servers') {
        const { data: topServers } = await supabase
          .from('servers')
          .select('slug, name, tagline, description, categories, github_stars, score_total, tools, score_security, score_maintenance, score_documentation, npm_weekly_downloads, transport, compatible_clients')
          .eq('is_archived', false)
          .gt('score_total', 0)
          .order('score_total', { ascending: false })
          .limit(15)
        seoData.topServers = topServers || []
        seoData.stats = await getEcosystemStats()
      } else if (topic.dataNeeded === 'category' && topic.category) {
        seoData.categoryServers = await getTopServersInCategory(topic.category)
        seoData.stats = await getEcosystemStats()
      } else if (topic.dataNeeded === 'ecosystem-stats') {
        seoData.stats = await getEcosystemStats()
        const { data: topServers } = await supabase
          .from('servers')
          .select('slug, name, tagline, categories, github_stars, score_total, tools, npm_weekly_downloads')
          .eq('is_archived', false)
          .order('score_total', { ascending: false })
          .limit(10)
        seoData.topServers = topServers || []
      } else if (topic.dataNeeded === 'security') {
        // Same adoption floor as the alert posts, capped to keep the prompt small.
        seoData.alerts = (await getSecurityAlerts()).slice(0, ALERT_MAX_ADVISORIES)
        seoData.stats = await getEcosystemStats()
        const { data: secStats } = await supabase
          .from('servers')
          .select('slug, name, score_total, score_security, cve_count, has_authentication, has_tool_poisoning')
          .eq('is_archived', false)
          .gt('cve_count', 0)
          .order('cve_count', { ascending: false })
          .limit(10)
        seoData.serversWithCVEs = secStats || []
      }

      plans.push({
        type: 'seo-guide',
        data: { topic, ...seoData },
        prompt: buildSeoGuidePrompt(topic, seoData),
      })
    }
  }

  // Priority 6: Category deep dive (fallback)
  if (plans.length < MAX_JOBS) {
    const lastCategory = meta.lastCategoryDeepDive
    const candidates = CATEGORIES.filter(c => c !== lastCategory)
    const category = candidates[Math.floor(Math.random() * candidates.length)]
    const servers = await getTopServersInCategory(category)
    if (servers.length >= 3) {
      plans.push({
        type: 'category-deep-dive',
        data: { category, servers },
        prompt: buildCategoryDeepDivePrompt(category, servers),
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

const SYSTEM_PROMPT = `You are a senior technical editor for MCPpedia, a catalog of MCP (Model Context Protocol) servers.
Write a blog post in MDX format (Markdown + JSX components). Do NOT include frontmatter — that's handled separately.

VOICE & TONE:
- Write like a sharp, opinionated editor — not a press release. Have a point of view.
- Short paragraphs (2-3 sentences max). Let the text breathe.
- Open with a hook that makes the reader care. No throat-clearing like "In this article..."
- Use bold for emphasis on key phrases. Use em dashes for asides.
- End with a strong closing line — a verdict, a call to action, or a provocation.

CUSTOM COMPONENTS (use these to break up walls of text):
- <PullQuote>A standout sentence that deserves emphasis</PullQuote> — use 1-2 per article for key insights
- <Callout type="tip|info|warning|fire">Important aside or highlight</Callout> — use for stats, warnings, or key takeaways
- <SectionLabel>Label text</SectionLabel> — centered divider label between major sections
- <ScoreBreakdown><ScoreRow label="Security" points="30" description="..." />...</ScoreBreakdown> — for score analysis
- <StatGrid><Stat value="150+" label="New Servers" detail="This week" />...</StatGrid> — for stat highlights
- IMPORTANT: All component props must be strings (points="30" not points={30})
- Use --- (horizontal rules) between major sections for visual breathing room

FORMATTING RULES:
- Every claim must be backed by the data provided. Do not invent features, stats, or capabilities.
- Use specific numbers: star counts, tool counts, scores, percentages.
- Link to MCPpedia server pages using [ServerName](/s/server-slug).
- Use ## for major sections, ### for subsections. Never use #.
- Numbered lists (### 1. Title) for ranked items or sequential trends.
- Bullet lists for feature lists and summaries.

Also return a JSON block at the very end of your response (after the article) with this exact format:
\`\`\`json
{"title": "Short punchy title under 80 chars", "description": "One sentence summary under 160 chars", "hook": "A provocative 1-2 sentence hook for social media sharing. Make it specific, surprising, or contrarian. Use real numbers. This is what people see on Twitter/LinkedIn — make them click."}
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

function buildSpotlightPrompt(server: Record<string, unknown>): string {
  return `Write a SERVER SPOTLIGHT article (600-1000 words) about this MCP server.

SERVER DATA:
${JSON.stringify(server, null, 2)}

Write the article now. Cover: what the server does, its tools/capabilities, quality scores, and who would benefit from using it. Be specific about the tools available and link to the server page.`
}

function buildSecurityAlertPrompt(alerts: unknown[]): string {
  return `Write a SECURITY ALERT article (400-600 words) about recent security advisories affecting MCP servers.

SECURITY ADVISORIES:
${JSON.stringify(alerts, null, 2)}

Write the article now. For each advisory, explain the severity, what's affected, and what users should do. Link to affected server pages on MCPpedia.`
}

function buildTrendingPrompt(trending: unknown[]): string {
  return `Write a TRENDING article (600-1000 words) about the MCP servers gaining the most stars this week.

TRENDING SERVERS:
${JSON.stringify(trending.slice(0, 10), null, 2)}

Write the article now. Analyze what these servers have in common, why they might be gaining attention, and highlight the top 5 with specific details.`
}

function buildCategoryDeepDivePrompt(category: string, servers: unknown[]): string {
  return `Write a CATEGORY DEEP DIVE article (800-1200 words) about MCP servers in the "${category}" category.

TOP SERVERS IN THIS CATEGORY:
${JSON.stringify(servers, null, 2)}

Write the article now. Give an overview of the category, compare the top servers (scores, tools, maintenance), and recommend which to use for different needs. Be opinionated — pick clear winners where the data supports it.`
}

function buildSeoGuidePrompt(topic: typeof SEO_TOPICS[number], data: Record<string, unknown>): string {
  const dataSection = Object.entries(data)
    .map(([key, val]) => `${key.toUpperCase()}:\n${JSON.stringify(val, null, 2)}`)
    .join('\n\n')

  return `Write an SEO-OPTIMIZED article (1000-1500 words) targeting the search query: "${topic.keyword}"

TITLE (use this exact title): ${topic.title}
ARTICLE INTENT: ${topic.intent}
ANGLE: ${topic.angle}

REAL DATA FROM MCPPEDIA:
${dataSection}

IMPORTANT SEO RULES:
- Use the target keyword "${topic.keyword}" naturally in the first paragraph and 2-3 more times throughout.
- Include related keywords naturally (MCP, Model Context Protocol, Claude, AI tools, etc.)
- Use ## headings that include search-relevant terms.
- Open with a paragraph that directly answers the search query — this is what Google shows as a snippet.
- Include specific numbers and data from the provided data.
- Link to MCPpedia server pages: [ServerName](/s/server-slug)
- Link to MCPpedia features: [scoring methodology](/methodology), [server browser](/servers), [comparison tool](/compare)
- End with a clear call to action pointing readers to MCPpedia.
- This article needs to be SUBSTANTIALLY more useful than what competitors offer. Go deep.

Write the article now.`
}

// ---------- Article Generation ----------

async function generateArticle(plan: ArticlePlan): Promise<{ slug: string; content: string; featuredServers: string[] } | null> {
  const model = modelForType(plan.type)
  console.log(`  Generating ${plan.type} article (${model})...`)

  const response = await callClaude(SYSTEM_PROMPT, plan.prompt, model)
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

  // For SEO guides, prefer the pre-defined SEO title for consistency
  if (plan.type === 'seo-guide' && plan.data.topic) {
    const topic = plan.data.topic as typeof SEO_TOPICS[number]
    title = topic.title
  }

  if (articleBody.length < 200) {
    console.error('  Article too short, skipping')
    return null
  }

  // Extract featured server slugs from data
  const featuredServers = extractServerSlugs(plan.data)

  const slug = `${todayStr()}-${toSlug(title)}`

  const frontmatter = [
    '---',
    `title: "${title.replace(/"/g, '\\"')}"`,
    `description: "${description.replace(/"/g, '\\"')}"`,
    `hook: "${hook.replace(/"/g, '\\"')}"`,
    `date: "${todayStr()}"`,
    `tags: ${JSON.stringify(getTagsForType(plan.type))}`,
    `category: "${plan.type === 'seo-guide' ? 'category-deep-dive' : plan.type}"`,
    `featuredServers: ${JSON.stringify(featuredServers.slice(0, 10))}`,
    '---',
    '',
  ].join('\n')

  return { slug, content: frontmatter + articleBody + '\n', featuredServers }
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
    'server-spotlight': ['spotlight', 'review'],
    'security-alert': ['security', 'cve', 'advisory'],
    'trending': ['trending', 'stars', 'popular'],
    'category-deep-dive': ['deep-dive', 'comparison', 'guide'],
    'seo-guide': ['guide', 'tutorial', 'how-to', 'seo'],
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
  if (plan.type === 'server-spotlight' && result.featuredServers.length > 0) {
    meta.lastSpotlightSlugs = [
      ...result.featuredServers.slice(0, 3),
      ...meta.lastSpotlightSlugs.slice(0, 7),
    ]
  }
  if (plan.type === 'category-deep-dive') {
    meta.lastCategoryDeepDive = (plan.data.category as string) || null
    meta.lastCategoryDeepDiveDate = todayStr()
  }
  if (plan.type === 'seo-guide' && plan.data.topic) {
    const topic = plan.data.topic as typeof SEO_TOPICS[number]
    meta.publishedSeoTopics = [...(meta.publishedSeoTopics || []), topic.keyword]
    meta.lastSeoTopicIndex = SEO_TOPICS.findIndex(t => t.keyword === topic.keyword)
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
    SYSTEM_PROMPT,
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
  console.log(`=== MCPpedia Blog Generator (${securityOnly ? 'security-only, ' : ''}prepare) ===`)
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
  console.log(`=== MCPpedia Blog Generator (${securityOnly ? 'security-only, ' : ''}finalize) ===`)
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
  console.log(`=== MCPpedia Blog Generator (${securityOnly ? 'security-only, ' : ''}render) ===`)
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
  console.log(`=== MCPpedia Blog Generator${securityOnly ? ' (security-only)' : ''} ===`)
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
