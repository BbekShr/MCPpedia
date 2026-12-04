import Link from 'next/link'
import type { Metadata } from 'next'
import { SITE_NAME, SITE_URL } from '@/lib/constants'
import {
  JsonLdScript,
  generateBreadcrumbJsonLd,
  generateCollectionJsonLd,
  generateItemListJsonLd,
} from '@/lib/seo'
import {
  getAllSkills,
  getFeaturedSkills,
  getTrendingSkills,
  getSkillCategoriesWithCounts,
  getSkillFreshness,
  SKILL_CATEGORY_LABELS,
} from '@/lib/skills'
import SkillsBrowser from '@/components/SkillsBrowser'
import HubIntro from '@/components/HubIntro'

export const metadata: Metadata = {
  title: { absolute: `Claude Code Skills Directory - ${SITE_NAME}` },
  description:
    'Find a Claude Code skill and copy its install command. Every entry ships a real SKILL.md, shows which agents it works with, and has stars and last-push dates refreshed from GitHub weekly.',
  openGraph: {
    title: `Claude Code Skills Directory - ${SITE_NAME}`,
    description:
      'Skills and plugins for Claude Code, Codex, Cursor, Gemini CLI and more, each with a copy-paste install command.',
    url: `${SITE_URL}/skills`,
  },
  alternates: { canonical: `${SITE_URL}/skills` },
}

export default function SkillsPage() {
  const all = getAllSkills()
  const featured = getFeaturedSkills(6)
  const trending = getTrendingSkills(6)
  const categoriesWithCounts = getSkillCategoriesWithCounts()

  // Everything below is derived from the directory itself so the numbers
  // cannot go stale: the weekly bot rewrites data/skills.json and the next
  // build rewrites this page.
  const topCategories = [...categoriesWithCounts].sort((a, b) => b.count - a.count).slice(0, 3)
  const now = new Date()
  const lastUpdated = all
    .map(s => (s.last_updated ? new Date(s.last_updated) : null))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0] ?? now
  const activeCount = all.filter(s => getSkillFreshness(s, now) === 'active').length
  const officialCount = all.filter(s => s.author_type === 'official').length
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const newCount = all.filter(s => (s.added_at ?? '') >= monthAgo).length
  const stats = [
    { value: all.length, label: 'skills listed' },
    { value: officialCount, label: 'from official teams' },
    { value: activeCount, label: 'pushed in the last 90 days' },
    { value: newCount, label: 'added in the last 30 days' },
  ]

  return (
    <div className="max-w-[1200px] mx-auto px-4 py-8">
      <JsonLdScript
        data={[
          generateBreadcrumbJsonLd([
            { name: 'Home', url: SITE_URL },
            { name: 'Skills', url: `${SITE_URL}/skills` },
          ]),
          generateCollectionJsonLd(
            'Claude Code Skills Directory',
            'Curated, high-quality Claude Code skills and plugins.',
            `${SITE_URL}/skills`
          ),
          generateItemListJsonLd(
            all.map(s => ({
              name: s.name,
              url: `${SITE_URL}/skills/${s.slug}`,
              description: s.tagline,
            }))
          ),
        ]}
      />

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-semibold text-text-primary mb-2">
          Claude Code Skills Directory
        </h1>
        <p className="text-text-muted max-w-2xl">
          Find a skill for the job, check that it is still maintained, and copy the install
          command. Works for Claude Code, Codex, Cursor, Gemini CLI and other agents that read
          SKILL.md.
        </p>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        {stats.map(stat => (
          <div key={stat.label} className="border border-border rounded-md px-4 py-3 bg-bg">
            <dd className="text-2xl font-semibold text-text-primary leading-tight">{stat.value}</dd>
            <dt className="text-xs text-text-muted">{stat.label}</dt>
          </div>
        ))}
      </dl>

      {/* Interactive search + browse */}
      <SkillsBrowser
        skills={all}
        featured={featured}
        trending={trending}
        categoriesWithCounts={categoriesWithCounts}
      />

      {/* What the labels mean + how installing works */}
      <section aria-labelledby="skills-guide-heading" className="mt-14 border-t border-border pt-8">
        <h2 id="skills-guide-heading" className="text-lg font-semibold text-text-primary mb-4">
          Reading this directory
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm text-text-muted">
          <div>
            <h3 className="font-semibold text-text-primary mb-1">Skill, collection, plugin, marketplace</h3>
            <p>
              A <strong className="text-text-primary">skill</strong> is one folder with a SKILL.md.
              A <strong className="text-text-primary">collection</strong> is a repo of many.
              A <strong className="text-text-primary">plugin</strong> bundles skills with commands,
              hooks or MCP servers and installs through Claude Code&apos;s <code>/plugin</code>.
              A <strong className="text-text-primary">marketplace</strong> is a catalog you add once
              and install plugins from.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-text-primary mb-1">The install command</h3>
            <p>
              Where the author documents a command, that is the one on the card. Otherwise the card
              shows <code>npx skills add owner/repo</code>, the open{' '}
              <a
                href="https://github.com/vercel-labs/skills"
                target="_blank"
                rel="noreferrer"
                className="text-accent hover:text-accent-hover"
              >
                skills CLI
              </a>
              , which copies any repo&apos;s SKILL.md folders into the agents it finds on your
              machine.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-text-primary mb-1">Before you install</h3>
            <p>
              A skill is instructions your agent will follow, sometimes with scripts it will run
              under your permissions. Stars can be bought and are counted per repo, not per skill.
              Open the SKILL.md and any bundled scripts first, and prefer entries that were pushed
              recently.
            </p>
          </div>
        </div>
      </section>

      <div className="mt-10">
        <HubIntro
          updatedAt={lastUpdated}
          paragraphs={[
            `This directory lists ${all.length} Claude Code skills across ${categoriesWithCounts.length} ` +
              `categories${topCategories.length ? `, the largest being ${topCategories.map(c => `${SKILL_CATEGORY_LABELS[c.category]} (${c.count})`).join(', ')}` : ''}. ` +
              `A skill is not an MCP server: an MCP server gives an agent new tools to call over a protocol, ` +
              `while a skill gives it instructions, context and a workflow for a task it can already do. ` +
              `Most real setups end up using both.`,
            `Every entry must actually ship a SKILL.md, link to its source repository and say which agents ` +
              `it works with. A weekly bot re-reads every listed repository on GitHub, so the star count, ` +
              `license and last-push date on each card are at most a week old, renamed repositories are ` +
              `followed, and archived ones are dropped. The same run adds new repositories that clear the ` +
              `bar. Apps and platforms that merely include a SKILL.md are removed by hand.`,
          ]}
          siblingsLabel="Also see"
          siblings={[
            { label: 'Best MCP servers', href: '/best' },
            { label: 'All MCP servers', href: '/servers' },
            { label: 'Getting started with MCP', href: '/get-started' },
            { label: 'MCPpedia MCP server', href: '/mcp' },
          ]}
        />
      </div>

      {/* Submit CTA */}
      <section className="mt-6 border-t border-border pt-8">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary mb-1">
              Missing a skill, or spotted one that should not be here?
            </h2>
            <p className="text-sm text-text-muted">
              Open an issue with the repo URL. New entries need a SKILL.md and a push in the last 18 months.
            </p>
          </div>
          <Link
            href="https://github.com/BbekShr/MCPpedia/issues/new"
            className="shrink-0 text-sm px-3 py-1.5 rounded-md bg-accent text-accent-fg hover:bg-accent-hover"
            target="_blank"
            rel="noreferrer"
          >
            Suggest a skill
          </Link>
        </div>
      </section>
    </div>
  )
}
