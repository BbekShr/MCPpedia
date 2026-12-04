// Skills data model. data/skills.json is the store: a hand-curated seed, grown
// and kept fresh by bots/scan-skills.ts (weekly: refreshes stars / last push /
// license / renames for every entry, then appends new repos that ship a SKILL.md).
import skillsData from '@/data/skills.json'

export const SKILL_CATEGORIES = [
  'development-workflow',
  'testing',
  'design',
  'data',
  'writing',
  'research',
  'product',
  'marketing',
  'media',
  'knowledge',
  'security',
  'meta',
  'other',
] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  'development-workflow': 'Development Workflow',
  'testing': 'Testing & Debugging',
  'design': 'Design & Frontend',
  'data': 'Data & Documents',
  'writing': 'Writing & Content',
  'research': 'Research & Analysis',
  'product': 'Product & Planning',
  'marketing': 'Marketing & SEO',
  'media': 'Video & Media',
  'knowledge': 'Memory & Knowledge',
  'security': 'Security',
  'meta': 'Meta & Skill-Building',
  'other': 'Other',
}

export const SKILL_CATEGORY_ICONS: Record<SkillCategory, string> = {
  'development-workflow': '⚙',
  'testing': '🧪',
  'design': '🎨',
  'data': '📊',
  'writing': '✍',
  'research': '🔬',
  'product': '🧭',
  'marketing': '📣',
  'media': '🎬',
  'knowledge': '🧠',
  'security': '🛡',
  'meta': '🧩',
  'other': '📦',
}

export const SKILL_COMPATIBLE_AGENTS = [
  'claude-code',
  'claude-desktop',
  'codex',
  'cursor',
  'gemini-cli',
  'copilot-cli',
  'opencode',
] as const

export type SkillAgent = (typeof SKILL_COMPATIBLE_AGENTS)[number]

export const SKILL_AGENT_LABELS: Record<SkillAgent, string> = {
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude Desktop',
  'codex': 'Codex CLI',
  'cursor': 'Cursor',
  'gemini-cli': 'Gemini CLI',
  'copilot-cli': 'Copilot CLI',
  'opencode': 'OpenCode',
}

export type SkillType = 'plugin' | 'skill-collection' | 'skill' | 'marketplace'

export const SKILL_TYPE_LABELS: Record<SkillType, string> = {
  'skill': 'Skill',
  'skill-collection': 'Collection',
  'plugin': 'Plugin',
  'marketplace': 'Marketplace',
}

export interface Skill {
  slug: string
  name: string
  tagline: string
  description?: string
  repo: string
  github_url: string
  homepage_url?: string
  author: string
  author_type: 'official' | 'community'
  license: string | null
  stars: number
  /** Date of the repo's last push (YYYY-MM-DD), refreshed weekly by the bot. */
  last_updated?: string
  /** Date this entry joined the directory (YYYY-MM-DD). */
  added_at?: string
  /** Why an entry is kept in the data file but never listed. Hidden entries
   *  stay so the weekly bot does not find the repo and add it again.
   *  `archived` is set and cleared by the bot; `not-a-skill` is a curation
   *  call (an app or platform that merely ships a SKILL.md). */
  hidden?: 'archived' | 'not-a-skill'
  category: SkillCategory
  tags: string[]
  compatible_with: SkillAgent[]
  type: SkillType
  featured?: boolean
  install: {
    claude_code?: string
    codex?: string
    cursor?: string
    gemini?: string
    manual?: string
  }
}

const skills = (skillsData as Skill[]).filter(s => !s.hidden)

const DAY_MS = 24 * 60 * 60 * 1000

export type SkillFreshness = 'active' | 'quiet' | 'stale'

export const SKILL_FRESHNESS_LABELS: Record<SkillFreshness, string> = {
  active: 'Active',
  quiet: 'Quiet',
  stale: 'Stale',
}

/** Maintenance signal from the repo's last push: active = pushed in the last
 *  90 days, quiet = within a year, stale = older (or unknown). */
export function getSkillFreshness(skill: Pick<Skill, 'last_updated'>, now: Date = new Date()): SkillFreshness {
  const t = skill.last_updated ? new Date(skill.last_updated).getTime() : NaN
  if (Number.isNaN(t)) return 'stale'
  const days = (now.getTime() - t) / DAY_MS
  if (days <= 90) return 'active'
  if (days <= 365) return 'quiet'
  return 'stale'
}

/** The bot writes this placeholder for entries it adds: it is a pointer to the
 *  README, not something a reader can run. */
export function isGenericInstall(install: Skill['install']): boolean {
  const keys = Object.keys(install)
  return keys.length === 1 && keys[0] === 'manual' && /^Clone \S+ and copy its skill folder/.test(install.manual ?? '')
}

export function genericInstallText(repo: string): string {
  return `Clone ${repo} and copy its skill folder(s) into your .claude/skills/ directory — see the repo README for details.`
}

const COMMAND_START = /^(npx|npm|pnpm|bunx|git clone|curl|uv|uvx|pipx|pip|brew|gh|claude|\/plugin)\b/
// A command with prose glued on ("git clone … — see README", "… (use as a
// project template)") is not safe to hand to a copy button.
const COMMAND_PROSE = / — | \(/

function isRunnable(text: string | undefined): text is string {
  return !!text && COMMAND_START.test(text) && !COMMAND_PROSE.test(text)
}

export interface SkillInstallCommand {
  command: string
  /** Where the command runs: inside the agent ("Claude Code") or a shell. */
  where: 'Claude Code' | 'Terminal'
  /** True when the command is the generic `skills` CLI fallback rather than
   *  one the author documented. */
  universal: boolean
}

/**
 * One copy-pasteable install command per skill. Prefers what the author
 * documented (a Claude Code plugin command, then a runnable manual command);
 * otherwise falls back to the open `skills` CLI (`npx skills add owner/repo`),
 * which installs any repo that ships a SKILL.md into whichever agents it finds.
 * Lists and marketplaces with nothing runnable return null: they are browsed,
 * not installed.
 */
export function getInstallCommand(skill: Skill): SkillInstallCommand | null {
  const cc = skill.install.claude_code?.trim()
  if (isRunnable(cc)) {
    return { command: cc, where: cc.startsWith('/') ? 'Claude Code' : 'Terminal', universal: false }
  }
  const manual = skill.install.manual?.trim()
  if (isRunnable(manual)) {
    return { command: manual, where: manual.startsWith('/') ? 'Claude Code' : 'Terminal', universal: false }
  }
  if (skill.type === 'marketplace') return null
  const sub = skill.install.manual?.match(/^Copy skills\/([a-z0-9-]+)\/ from /)?.[1]
  return {
    command: `npx skills add ${skill.repo}${sub ? ` --skill ${sub}` : ''}`,
    where: 'Terminal',
    universal: true,
  }
}

/** How many listed entries live in the same repo. Stars are a repo-level
 *  number, so an entry that shares its repo is showing the collection's stars. */
export function getRepoEntryCount(repo: string): number {
  const key = repo.toLowerCase()
  return skills.filter(s => s.repo.toLowerCase() === key).length
}

export function getAllSkills(): Skill[] {
  return [...skills].sort((a, b) => {
    // Featured first, then official, then by stars desc
    if (a.featured && !b.featured) return -1
    if (!a.featured && b.featured) return 1
    if (a.author_type === 'official' && b.author_type !== 'official') return -1
    if (a.author_type !== 'official' && b.author_type === 'official') return 1
    return (b.stars || 0) - (a.stars || 0)
  })
}

export function getSkill(slug: string): Skill | undefined {
  return skills.find(s => s.slug === slug)
}

export function getSkillsByCategory(category: SkillCategory): Skill[] {
  return getAllSkills().filter(s => s.category === category)
}

export function getFeaturedSkills(limit = 6): Skill[] {
  return getAllSkills().filter(s => s.featured).slice(0, limit)
}

export function getSkillCategoriesWithCounts(): { category: SkillCategory; count: number }[] {
  const counts = new Map<SkillCategory, number>()
  for (const s of skills) {
    counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
  }
  return SKILL_CATEGORIES
    .map(category => ({ category, count: counts.get(category) ?? 0 }))
    .filter(c => c.count > 0)
}

const TRENDING_WINDOW_DAYS = 60

/**
 * Trending = actively maintained (pushed within TRENDING_WINDOW_DAYS) and
 * popular (sorted by stars). Skips every editor's pick, so the section never
 * repeats "Start here", and takes one entry per repo: stars are a repo-level
 * number, so the individual skills of one big collection would otherwise fill
 * the whole row with the same count.
 */
export function getTrendingSkills(limit = 6, now: Date = new Date()): Skill[] {
  const cutoff = now.getTime() - TRENDING_WINDOW_DAYS * DAY_MS
  const seenRepos = new Set<string>()
  return getAllSkills()
    .filter(s => !s.featured)
    .filter(s => s.last_updated && new Date(s.last_updated).getTime() >= cutoff)
    .sort((a, b) => (b.stars || 0) - (a.stars || 0))
    .filter(s => {
      const key = s.repo.toLowerCase()
      if (seenRepos.has(key)) return false
      seenRepos.add(key)
      return true
    })
    .slice(0, limit)
}
