/**
 * Deterministic blog article templates.
 *
 * These render a finished article body from Supabase data alone — no model call,
 * no credential, nothing that can 401. The blog ran on the Claude Code action
 * (subscription-billed via CLAUDE_CODE_OAUTH_TOKEN) until that token started
 * returning `authentication_error: Invalid bearer token` on 2026-06-25; two
 * refreshes later it still did, and the blog had been dark for nine weeks. A
 * template path has no credential to expire, so the schedule cannot silently
 * stop producing posts again.
 *
 * Each renderer returns the SAME shape the model was prompted for — article body
 * followed by a ```json metadata block — so `buildArticleFromResponse` in
 * generate-blog.ts parses this output through the identical slug/frontmatter
 * path it used for generated prose. Nothing downstream knows the difference.
 *
 * Every sentence here is either fixed copy or a value read straight off a row.
 * Do not add a claim that isn't in the data — CLAUDE.md §4: blog claims are
 * fact-checked against the real codebase and Supabase, never asserted.
 */

import type { Finding, PatchDigest, PatchItem } from './weekly-issue'

// ---------- Row shapes (only the fields the templates actually read) ----------

export interface ServerRow {
  slug: string
  name?: string | null
  tagline?: string | null
  description?: string | null
  categories?: string[] | null
  github_stars?: number | null
  score_total?: number | null
  score_security?: number | null
  score_maintenance?: number | null
  score_documentation?: number | null
  score_efficiency?: number | null
  score_compatibility?: number | null
  tools?: unknown[] | null
  tool_count?: number | null
  resources?: unknown[] | null
  prompts?: unknown[] | null
  transport?: string[] | null
  npm_package?: string | null
  pip_package?: string | null
  github_url?: string | null
  cve_count?: number | null
  starGain?: number
}

export interface AdvisoryRow {
  id: string
  cve_id?: string | null
  severity?: string | null
  title?: string | null
  description?: string | null
  published_at?: string | null
  servers?: { slug?: string | null; name?: string | null } | { slug?: string | null; name?: string | null }[] | null
}

export interface EcosystemStats {
  totalServers: number
  newThisWeek: number
}

export interface RenderedArticle {
  title: string
  description: string
  hook: string
  body: string
}

// ---------- Text safety ----------

/**
 * MDX parses `{` as an expression and `<` as a JSX tag, so a server named
 * `foo<bar>` or a tagline containing `{query}` would break the page build at
 * request time — for a bot-written file nobody reviews before it ships. Escape
 * both, plus the markdown link brackets, in every value that comes from the DB.
 */
export function mdxText(value: unknown): string {
  return String(value ?? '')
    .replace(/[{}]/g, m => (m === '{' ? '&#123;' : '&#125;'))
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Same, for text used as a markdown link label, where `[` / `]` also break. */
function linkLabel(value: unknown): string {
  return mdxText(value).replace(/[[\]]/g, '')
}

/** Same, for a double-quoted JSX prop value. */
function propText(value: unknown): string {
  return mdxText(value).replace(/"/g, '&quot;')
}

/**
 * Flatten DB prose that is itself markdown into plain running text.
 *
 * Advisory descriptions arrive from OSV as full markdown documents — `###
 * Summary`, fenced code, the lot. Collapsing that to one line without stripping
 * the syntax leaves a `#` at the head of the line, which markdown then renders
 * as a page-level heading in the middle of the post, wrecking the outline. Strip
 * the block syntax before the whitespace collapse, not after.
 */
function flattenMarkdown(value: unknown): string {
  return String(value ?? '')
    .replace(/```[\s\S]*?```/g, ' ')      // fenced code blocks
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')    // ATX headings
    .replace(/^\s{0,3}>\s?/gm, '')         // blockquote markers
    .replace(/^\s*[-*+]\s+/gm, '')         // list bullets
    // OSV bodies are section-labelled ("### Summary", "### Impact"). Once the
    // heading markers are gone those labels are bare words that read as noise
    // mid-sentence, so drop the ones that stood alone on their own line.
    .replace(/^\s*(summary|details|impact|overview|description|poc|background)\s*[:.]?\s*$/gim, '')
    .trim()
}

/** Trim a DB string to a sentence-ish length without cutting mid-word. */
function clamp(value: unknown, max: number): string {
  const text = mdxText(flattenMarkdown(value))
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,.;:]$/, '')}…`
}

// ---------- Small formatters ----------

function displayName(s: ServerRow): string {
  if (s.name) return mdxText(s.name)
  return s.slug
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function serverLink(s: ServerRow): string {
  return `[${linkLabel(displayName(s))}](/s/${s.slug})`
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function toolCount(s: ServerRow): number {
  if (Array.isArray(s.tools)) return s.tools.length
  return num(s.tool_count)
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

function grade(score: number): string {
  if (score >= 80) return 'A'
  if (score >= 60) return 'B'
  if (score >= 40) return 'C'
  if (score >= 20) return 'D'
  return 'F'
}

/** Join a list into readable prose: "a", "a and b", "a, b and c". */
function proseList(items: string[]): string {
  if (items.length <= 1) return items[0] || ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function categoryTitle(category: string): string {
  return category
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/**
 * Pick one of several fixed phrasings, keyed off the data itself.
 *
 * These posts ship on a schedule, so an opener that is byte-identical every
 * week reads like a broken cron job rather than a column. The choice is a pure
 * function of the seed — same input, same post, so a re-run is idempotent.
 */
function variant<T>(options: T[], seed: number): T {
  return options[Math.abs(Math.trunc(seed)) % options.length]
}

/** Stable small integer derived from a string, for seeding `variant`. */
function seedFrom(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return h
}

function todayISO(): string {
  return new Date().toISOString().split('T')[0]
}

// ---------- Shared fragments ----------

function serverCard(s: ServerRow): string {
  const props = [`slug="${s.slug}"`, `name="${propText(displayName(s))}"`]
  if (s.score_total != null) props.push(`score={${num(s.score_total)}}`)
  const tools = toolCount(s)
  if (tools > 0) props.push(`tools={${tools}}`)
  if (s.cve_count != null) props.push(`cves={${num(s.cve_count)}}`)
  const transport = (s.transport || [])[0]
  if (transport) props.push(`transport="${propText(transport)}"`)
  return `<ServerCardMini ${props.join(' ')} />`
}

/** One server, described entirely in numbers we hold. */
function serverSentence(s: ServerRow): string {
  const facts: string[] = []
  const tools = toolCount(s)
  if (tools > 0) facts.push(`exposes ${plural(tools, 'tool')}`)
  if (num(s.github_stars) > 0) facts.push(`carries ${plural(num(s.github_stars), 'GitHub star')}`)
  if (s.score_total != null) facts.push(`scores ${num(s.score_total)}/100 (grade ${grade(num(s.score_total))})`)
  if (!facts.length) return `${serverLink(s)} is newly catalogued.`
  return `${serverLink(s)} ${proseList(facts)}.`
}

const METHODOLOGY_NOTE =
  'Scores are the MCPpedia 0–100 rating — security, maintenance, efficiency, documentation and compatibility, weighted as described in the [scoring methodology](/methodology).'

function footer(): string {
  return [
    '---',
    '',
    `*Compiled automatically from the MCPpedia catalog on ${todayISO()}. ${METHODOLOGY_NOTE} Browse the full catalog at [mcppedia.org/servers](/servers), or compare any two servers side by side with the [comparison tool](/compare).*`,
  ].join('\n')
}

// ---------- Weekly issue ----------

export interface WeeklyPick extends Omit<ServerRow, 'tools'> {
  tools?: Array<{ name: string; description: string }> | null
  install_configs?: Record<string, unknown> | null
  license?: string | null
  requires_api_key?: boolean | null
}

export interface WeeklyIssue {
  pick: WeeklyPick
  runnersUp?: WeeklyPick[]
  patchItems?: PatchItem[]
  patchTotals?: PatchDigest['totals']
  finding?: Finding | null
}

/** The first client config we hold, as a JSON code block. Never synthesised. */
function installBlock(pick: WeeklyPick): string[] {
  const configs = pick.install_configs
  if (!configs || typeof configs !== 'object') return []
  const [client, config] = Object.entries(configs)[0] || []
  if (!client || !config || typeof config !== 'object') return []
  // A code fence is literal in MDX, so the JSON needs no escaping — but a
  // stray fence inside a value would close the block early.
  const json = JSON.stringify(config, null, 2)
  if (json.includes('```')) return []
  return [`Config for ${mdxText(client)}, as listed on the server's page:`, '', '```json', json, '```', '']
}

/**
 * The weekly issue: one server worth trying, what to patch, one catalog number.
 *
 * This is the fallback for a week the model step writes nothing. It has the
 * same three parts and the same code-chosen servers as the model-written issue;
 * what it cannot have is an opinion, so it states what the data says and stops.
 */
export function renderWeeklyIssue(issue: WeeklyIssue): RenderedArticle | null {
  const pick = issue?.pick
  if (!pick?.slug) return null

  const name = displayName(pick)
  const runnersUp = issue.runnersUp || []
  const patchItems = issue.patchItems || []
  const totals = issue.patchTotals || { advisories: 0, servers: 0, critical: 0, high: 0 }
  const finding = issue.finding || null

  const body: string[] = []

  // --- 1. The pick ---
  body.push(`## This week's pick: ${mdxText(name)}`, '')
  if (pick.tagline) body.push(clamp(pick.tagline, 240), '')
  // `tools` on a pick is the trimmed list built for the model prompt, so its
  // length is capped; the card and sentences must count from tool_count.
  const row = (s: WeeklyPick): ServerRow => ({ ...s, tools: null })
  body.push(serverCard(row(pick)), '')

  const facts: string[] = []
  if (num(pick.github_stars) > 0) {
    const gain = num(pick.starGain) > 0 ? ` (${num(pick.starGain).toLocaleString('en-US')} gained in the last seven days)` : ''
    facts.push(`${plural(num(pick.github_stars), 'GitHub star')}${gain}`)
  }
  if (num(pick.tool_count) > 0) facts.push(plural(num(pick.tool_count), 'tool'))
  if (pick.score_total != null) facts.push(`an MCPpedia score of ${num(pick.score_total)}/100`)
  facts.push('no recorded security advisories')
  body.push(`${serverLink(row(pick))} has ${proseList(facts)}.`, '')

  // The tool list itself is deliberately not printed. Stored tools are scraped
  // from READMEs and a meaningful share are prose fragments filed as tool names
  // (the 2026-12-03 pick had "hands", "unknown" and "refuses"). A model can
  // tell which entries are real; a template cannot, so it links to the page.
  body.push(`The full tool list and score breakdown are on ${serverLink(row(pick))}'s page.`, '')

  const practical: string[] = []
  if (pick.license) practical.push(`Licensed ${mdxText(pick.license)}`)
  if (pick.requires_api_key === true) practical.push('needs an API key')
  if (pick.requires_api_key === false) practical.push('no API key required')
  const transports = (pick.transport || []).map(t => mdxText(t))
  if (transports.length) practical.push(`runs over ${proseList(transports)}`)
  if (practical.length) body.push(`${practical.join(', ')}.`, '')

  body.push(...installBlock(pick))

  if (runnersUp.length) {
    body.push('### Also worth a look', '')
    runnersUp.forEach(s => {
      const tagline = s.tagline ? ` ${clamp(s.tagline, 160)}` : ''
      body.push(`- ${serverSentence(row(s))}${tagline}`)
    })
    body.push('')
  }

  // --- 2. What to patch ---
  body.push('---', '', '## What to patch this week', '')
  if (patchItems.length === 0) {
    body.push('No critical or high-severity advisories were recorded against active servers in the last seven days.', '')
  } else {
    body.push(
      `MCPpedia recorded ${plural(totals.advisories, 'critical or high-severity advisory', 'critical or high-severity advisories')} across ${plural(totals.servers, 'active server')} in the last seven days, ${totals.critical.toLocaleString('en-US')} of them critical. The ${patchItems.length === 1 ? 'most widely used affected server' : `${patchItems.length} most widely used affected servers`}:`,
      '',
    )
    patchItems.forEach(item => {
      const link = serverLink({ slug: item.slug, name: item.name })
      const count = item.critical + item.high
      const severity = item.critical > 0 ? `${item.critical} critical` : 'all high severity'
      const worst = item.advisories[0]
      const fix =
        item.withFix === count
          ? 'A fixed version is listed for each.'
          : item.withFix > 0
            ? `A fixed version is listed for ${item.withFix} of them.`
            : 'No fixed version is listed yet.'
      body.push(
        `- ${link} — ${plural(count, 'advisory', 'advisories')} (${severity}).${worst?.title ? ` Worst: ${clamp(worst.title, 120)}.` : ''} ${fix}`,
      )
    })
    body.push(
      '',
      `<Callout type="warning">If one of these is in your client config, check the version you run against the advisory list on its MCPpedia page before your next agent session.</Callout>`,
      '',
    )
  }

  // --- 3. One number ---
  if (finding) {
    body.push(
      '---',
      '',
      '## One number',
      '',
      '<StatGrid>',
      `  <Stat value="${propText(finding.value)}" label="${propText(finding.label)}" />`,
      '</StatGrid>',
      '',
      mdxText(finding.statement),
      '',
    )
  }

  body.push(footer())

  const patchPhrase = totals.servers > 0 ? `${plural(totals.servers, 'server')} to patch` : 'nothing urgent to patch'
  return {
    title: clamp(`${name}: this week's MCP pick, plus ${patchPhrase}`, 79),
    description: clamp(
      `This week's MCP server worth trying is ${name}. Plus ${totals.advisories.toLocaleString('en-US')} critical and high advisories across ${plural(totals.servers, 'active server')}.`,
      158,
    ),
    hook: clamp(
      `${name} is this week's MCP server worth installing${num(pick.starGain) > 0 ? ` — ${num(pick.starGain).toLocaleString('en-US')} new stars in seven days` : ''}. Also: ${patchPhrase}.`,
      220,
    ),
    body: body.join('\n'),
  }
}

// ---------- Server spotlight ----------

export function renderSpotlight(server: ServerRow): RenderedArticle | null {
  if (!server?.slug) return null

  const name = displayName(server)
  const total = num(server.score_total)
  const tools = toolCount(server)
  const seed = seedFrom(server.slug)

  const opener = variant(
    [
      `${serverLink(server)} scores ${total}/100 on MCPpedia — grade ${grade(total)}. Here is what is behind that number.`,
      `A grade ${grade(total)} at ${total}/100 puts ${serverLink(server)} above most of the catalog. The breakdown explains why.`,
      `${serverLink(server)} lands at ${total}/100. Worth unpacking which of the five scoring dimensions carried it.`,
    ],
    seed,
  )

  const body: string[] = [opener, '', serverCard(server), '']

  if (server.tagline) body.push(`> ${clamp(server.tagline, 220)}`, '')
  if (server.description) body.push(clamp(server.description, 600), '')

  body.push('<SectionLabel>Score Breakdown</SectionLabel>', '', '## Where the points come from', '')

  const rows: Array<[string, number | null | undefined, string]> = [
    ['Security', server.score_security, 'Advisories, authentication, and tool-poisoning checks.'],
    ['Maintenance', server.score_maintenance, 'Commit recency, release cadence, and issue handling.'],
    ['Efficiency', server.score_efficiency, 'Tool surface and runtime footprint.'],
    ['Documentation', server.score_documentation, 'README depth, install instructions, and examples.'],
    ['Compatibility', server.score_compatibility, 'Transports supported and clients known to work.'],
  ]
  const present = rows.filter(([, v]) => v != null)
  if (present.length) {
    body.push('<ScoreBreakdown>')
    present.forEach(([label, value, description]) => {
      body.push(`  <ScoreRow label="${label}" points="${num(value)}" description="${propText(description)}" />`)
    })
    body.push('</ScoreBreakdown>', '')

    const sorted = [...present].sort((a, b) => num(b[1]) - num(a[1]))
    const best = sorted[0]
    const worst = sorted[sorted.length - 1]
    if (best && worst && best[0] !== worst[0]) {
      body.push(
        `**${best[0]}** is the strongest dimension at ${num(best[1])} points; **${worst[0]}** is the weakest at ${num(worst[1])}. ${METHODOLOGY_NOTE}`,
        '',
      )
    }
  }

  const capabilities: string[] = []
  if (tools > 0) capabilities.push(`**${plural(tools, 'tool')}**`)
  if (Array.isArray(server.resources) && server.resources.length) {
    capabilities.push(`**${plural(server.resources.length, 'resource')}**`)
  }
  if (Array.isArray(server.prompts) && server.prompts.length) {
    capabilities.push(`**${plural(server.prompts.length, 'prompt')}**`)
  }
  if (capabilities.length) {
    body.push('<SectionLabel>Capabilities</SectionLabel>', '', '## What it exposes', '')
    body.push(`${mdxText(name)} exposes ${proseList(capabilities)}.`, '')
  }

  const install: string[] = []
  if (server.npm_package) install.push(`npm as \`${mdxText(server.npm_package)}\``)
  if (server.pip_package) install.push(`PyPI as \`${mdxText(server.pip_package)}\``)
  if (install.length) {
    body.push(`It ships on ${proseList(install)}. The [server page](/s/${server.slug}) carries the ready-to-paste client config.`, '')
  }

  if (num(server.cve_count) > 0) {
    body.push(
      `<Callout type="warning">MCPpedia currently tracks ${plural(num(server.cve_count), 'open advisory', 'open advisories')} against this server. Read the security section on its [server page](/s/${server.slug}) before deploying it.</Callout>`,
      '',
    )
  }

  body.push(footer())

  return {
    title: clamp(`${name}: A ${total}/100 MCP Server, Scored Line by Line`, 79),
    description: clamp(
      `${name} scores ${total}/100 on MCPpedia${tools > 0 ? ` and exposes ${plural(tools, 'tool')}` : ''}. The full five-dimension breakdown.`,
      158,
    ),
    hook: clamp(
      `${name} scores ${total}/100 — grade ${grade(total)}${tools > 0 ? `, across ${plural(tools, 'tool')}` : ''}. Here is exactly where the points came from.`,
      220,
    ),
    body: body.join('\n'),
  }
}

// ---------- Trending ----------

export function renderTrending(trending: ServerRow[]): RenderedArticle | null {
  if (!trending.length) return null

  const top = trending.slice(0, 10)
  const lead = top[0]
  const totalGain = top.reduce((sum, s) => sum + num(s.starGain), 0)
  const seed = seedFrom(todayISO() + lead.slug)

  const opener = variant(
    [
      `${plural(top.length, 'MCP server')} gained stars this week, ${totalGain.toLocaleString('en-US')} between them.`,
      `Star movement across the MCP catalog this week: ${totalGain.toLocaleString('en-US')} added across ${plural(top.length, 'server')}.`,
      `${totalGain.toLocaleString('en-US')} new GitHub stars landed across ${plural(top.length, 'MCP server')} this week.`,
    ],
    seed,
  )

  const body: string[] = [
    `${opener} ${serverLink(lead)} took the largest share.`,
    '',
    '<StatGrid>',
    `  <Stat value="+${num(lead.starGain).toLocaleString('en-US')}" label="Top Gainer" detail="${propText(displayName(lead))}" />`,
    `  <Stat value="${totalGain.toLocaleString('en-US')}" label="Stars Added" detail="Across the leaderboard" />`,
    `  <Stat value="${top.length}" label="Servers Moving" detail="Tracked this week" />`,
    '</StatGrid>',
    '',
    '<SectionLabel>The Leaderboard</SectionLabel>',
    '',
    '## Ranked by stars gained',
    '',
    '| # | Server | Stars gained | Total | Score |',
    '| ---: | --- | ---: | ---: | ---: |',
  ]

  top.forEach((s, i) => {
    body.push(
      `| ${i + 1} | ${serverLink(s)} | +${num(s.starGain).toLocaleString('en-US')} | ${num(s.github_stars).toLocaleString('en-US')} | ${s.score_total != null ? `${num(s.score_total)}/100` : '—'} |`,
    )
  })
  body.push('')

  const scored = top.filter(s => s.score_total != null)
  if (scored.length >= 3) {
    const avg = Math.round(scored.reduce((sum, s) => sum + num(s.score_total), 0) / scored.length)
    body.push(
      `<Callout type="info">The servers climbing fastest average **${avg}/100** on MCPpedia. Stars measure attention, not quality — the score is the part that survives a security review.</Callout>`,
      '',
    )
  }

  body.push('<SectionLabel>Top Three, In Detail</SectionLabel>', '', '## What they actually do', '')
  top.slice(0, 3).forEach(s => {
    body.push(`### ${mdxText(displayName(s))}`, '')
    if (s.tagline) body.push(clamp(s.tagline, 200), '')
    body.push(serverCard(s), '', serverSentence(s), '')
  })

  body.push(footer())

  return {
    title: clamp(
      `Trending MCP Servers: ${displayName(lead)} Leads With +${num(lead.starGain).toLocaleString('en-US')} Stars`,
      79,
    ),
    description: clamp(
      `${plural(top.length, 'MCP server')} gained ${totalGain.toLocaleString('en-US')} GitHub stars this week. The ranked leaderboard with scores.`,
      158,
    ),
    hook: clamp(
      `${totalGain.toLocaleString('en-US')} stars across ${plural(top.length, 'MCP server')} this week — ${displayName(lead)} took +${num(lead.starGain)}. Attention and quality are not the same list.`,
      220,
    ),
    body: body.join('\n'),
  }
}

// ---------- Security alert ----------

function advisoryServer(a: AdvisoryRow): { slug?: string | null; name?: string | null } | null {
  if (!a.servers) return null
  return Array.isArray(a.servers) ? a.servers[0] || null : a.servers
}

export function renderSecurityAlert(alerts: AdvisoryRow[]): RenderedArticle | null {
  if (!alerts.length) return null

  const critical = alerts.filter(a => a.severity === 'critical')
  const high = alerts.filter(a => a.severity === 'high')
  const affected = new Set(
    alerts.map(a => advisoryServer(a)?.slug).filter((s): s is string => Boolean(s)),
  )

  const severityPhrase = critical.length
    ? `${plural(critical.length, 'critical advisory', 'critical advisories')}`
    : `${plural(high.length, 'high-severity advisory', 'high-severity advisories')}`

  const body: string[] = [
    `MCPpedia picked up ${severityPhrase} affecting ${plural(affected.size, 'catalogued MCP server')} in the last seven days. Details, and what to do about each, below.`,
    '',
    '<StatGrid>',
    `  <Stat value="${alerts.length}" label="New Advisories" detail="Last 7 days" />`,
    `  <Stat value="${critical.length}" label="Critical" detail="Highest severity" />`,
    `  <Stat value="${affected.size}" label="Servers Affected" detail="In the catalog" />`,
    '</StatGrid>',
    '',
    `<Callout type="warning">If you run any server listed here, treat this as an action item rather than a newsletter. Check the version you have deployed against the advisory before your next agent run.</Callout>`,
    '',
    '<SectionLabel>The Advisories</SectionLabel>',
    '',
  ]

  alerts.forEach((a, i) => {
    const server = advisoryServer(a)
    const label = a.cve_id ? mdxText(a.cve_id) : `Advisory ${i + 1}`
    body.push(`## ${label}${a.severity ? ` — ${mdxText(a.severity).toUpperCase()}` : ''}`, '')
    if (a.title) body.push(`**${clamp(a.title, 200)}**`, '')
    if (server?.slug) {
      body.push(
        `Affects ${serverLink({ slug: server.slug, name: server.name })}.`,
        '',
        serverCard({ slug: server.slug, name: server.name }),
        '',
      )
    }
    if (a.description) body.push(clamp(a.description, 700), '')
    if (a.published_at) body.push(`*Published ${mdxText(String(a.published_at).split('T')[0])}.*`, '')
    body.push('---', '')
  })

  body.push(
    '## What to do',
    '',
    '1. Check which of these servers your client config actually loads — an MCP server you installed once and forgot still runs with the permissions you gave it.',
    '2. Upgrade to a patched version where the advisory names one.',
    '3. Where no patch exists, remove the server from your config until one does.',
    '',
    `Each affected server's page on MCPpedia carries its full advisory list and current security score.`,
    '',
    footer(),
  )

  const leadServer = advisoryServer(alerts[0])
  const leadName = leadServer?.name || leadServer?.slug || 'MCP servers'
  return {
    title: clamp(
      `Security Alert: ${severityPhrase} affecting ${affected.size === 1 ? mdxText(leadName) : `${affected.size} MCP servers`}`,
      79,
    ),
    description: clamp(
      `${plural(alerts.length, 'new security advisory', 'new security advisories')} across ${plural(affected.size, 'MCP server')}, with severity and remediation for each.`,
      158,
    ),
    hook: clamp(
      `${severityPhrase} just landed against ${plural(affected.size, 'MCP server')} in the catalog. If one of them is in your client config, this is an action item.`,
      220,
    ),
    body: body.join('\n'),
  }
}

// ---------- Category deep dive ----------

export function renderCategoryDeepDive(category: string, servers: ServerRow[]): RenderedArticle | null {
  if (servers.length < 3) return null

  const title = categoryTitle(category)
  const top = servers.slice(0, 10)
  const winner = top[0]
  const scored = top.filter(s => s.score_total != null)
  const avg = scored.length
    ? Math.round(scored.reduce((sum, s) => sum + num(s.score_total), 0) / scored.length)
    : 0

  const body: string[] = [
    `MCPpedia catalogues ${plural(servers.length, 'server')} under **${title}**. Ranked by score, ${serverLink(winner)} leads at ${num(winner.score_total)}/100.`,
    '',
    '<StatGrid>',
    `  <Stat value="${servers.length}" label="Servers Ranked" detail="${propText(title)}" />`,
    `  <Stat value="${num(winner.score_total)}/100" label="Top Score" detail="${propText(displayName(winner))}" />`,
    `  <Stat value="${avg}/100" label="Category Average" detail="Across the top ${top.length}" />`,
    '</StatGrid>',
    '',
    '<SectionLabel>The Ranking</SectionLabel>',
    '',
    `## Every ${title} server, by score`,
    '',
    '| # | Server | Score | Tools | Stars |',
    '| ---: | --- | ---: | ---: | ---: |',
  ]

  top.forEach((s, i) => {
    body.push(
      `| ${i + 1} | ${serverLink(s)} | ${s.score_total != null ? `${num(s.score_total)}/100` : '—'} | ${toolCount(s) || '—'} | ${num(s.github_stars).toLocaleString('en-US')} |`,
    )
  })
  body.push('')

  body.push('<SectionLabel>The Top Three</SectionLabel>', '', '## Where each one earns its place', '')
  top.slice(0, 3).forEach((s, i) => {
    body.push(`### ${i + 1}. ${mdxText(displayName(s))}`, '')
    if (s.tagline) body.push(clamp(s.tagline, 200), '')
    body.push(serverCard(s), '', serverSentence(s), '')
    if (s.score_security != null) {
      body.push(`Security scores ${num(s.score_security)} of a possible 30 on the MCPpedia rating.`, '')
    }
  })

  body.push(
    `<Callout type="tip">Picking between two of these? The [comparison tool](/compare) puts any pair side by side across all five scoring dimensions.</Callout>`,
    '',
    footer(),
  )

  return {
    title: clamp(`The Best ${title} MCP Servers, Ranked by Score`, 79),
    description: clamp(
      `All ${servers.length} ${title} MCP servers ranked by the MCPpedia score. ${displayName(winner)} leads at ${num(winner.score_total)}/100.`,
      158,
    ),
    hook: clamp(
      `${plural(servers.length, title + ' MCP server')} ranked by security, maintenance and docs — not by stars. ${displayName(winner)} takes the top slot at ${num(winner.score_total)}/100.`,
      220,
    ),
    body: body.join('\n'),
  }
}

// ---------- Entry point ----------

/**
 * Render a planned article to the body-plus-```json shape that
 * `buildArticleFromResponse` expects. Returns null when the plan's data cannot
 * carry a post (too few servers, no alerts), which the caller treats the same
 * way it treated a model returning nothing.
 */
export function renderArticle(type: string, data: Record<string, unknown>): string | null {
  let article: RenderedArticle | null = null

  switch (type) {
    case 'weekly-roundup':
      article = renderWeeklyIssue(data as unknown as WeeklyIssue)
      break
    case 'server-spotlight':
      article = renderSpotlight(data.server as ServerRow)
      break
    case 'trending':
      article = renderTrending((data.trending as ServerRow[]) || [])
      break
    case 'security-alert':
      article = renderSecurityAlert((data.alerts as AdvisoryRow[]) || [])
      break
    case 'category-deep-dive':
      article = renderCategoryDeepDive(data.category as string, (data.servers as ServerRow[]) || [])
      break
    default:
      return null
  }

  if (!article) return null

  const meta = JSON.stringify({
    title: article.title,
    description: article.description,
    hook: article.hook,
  })

  return `${article.body}\n\n\`\`\`json\n${meta}\n\`\`\`\n`
}
