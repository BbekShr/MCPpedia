'use client'

import { Suspense, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import type { Skill, SkillAgent, SkillCategory, SkillType } from '@/lib/skills'
import {
  SKILL_AGENT_LABELS,
  SKILL_CATEGORIES,
  SKILL_CATEGORY_ICONS,
  SKILL_CATEGORY_LABELS,
  SKILL_COMPATIBLE_AGENTS,
  SKILL_TYPE_LABELS,
} from '@/lib/skills'
import SkillCard from './SkillCard'
import { Icon } from '@/components/ui/icons'

interface Props {
  /** Every listed skill, already in the recommended order. */
  skills: Skill[]
  featured: Skill[]
  trending: Skill[]
  categoriesWithCounts: { category: SkillCategory; count: number }[]
}

const SORTS = {
  recommended: 'Recommended',
  stars: 'Most stars',
  updated: 'Recently updated',
  added: 'Newly added',
} as const
type Sort = keyof typeof SORTS

const TYPES = Object.keys(SKILL_TYPE_LABELS) as SkillType[]

function matchesQuery(skill: Skill, needle: string): boolean {
  const hay = [
    skill.name,
    skill.tagline,
    skill.description ?? '',
    skill.author,
    skill.repo,
    SKILL_CATEGORY_LABELS[skill.category],
    ...skill.tags,
    ...skill.compatible_with.map(a => SKILL_AGENT_LABELS[a]),
  ]
    .join(' ')
    .toLowerCase()
  return hay.includes(needle.toLowerCase())
}

const byDate = (key: 'last_updated' | 'added_at') => (a: Skill, b: Skill) =>
  (b[key] ?? '').localeCompare(a[key] ?? '') || (b.stars || 0) - (a.stars || 0)

const CHIP_BASE =
  'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm transition-colors border'
const CHIP_INACTIVE =
  'border-border text-text-muted hover:text-text-primary hover:bg-bg-tertiary'
const CHIP_ACTIVE =
  'border-accent bg-accent text-accent-fg hover:bg-accent-hover'
const SELECT_BASE =
  'px-3 py-1.5 text-sm border rounded-md bg-bg focus:outline-none focus:border-accent min-h-[36px]'

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null
}

/**
 * The filters live in the URL (?category=design&agent=cursor&sort=updated&q=…)
 * so a filtered view can be linked and survives a reload. `params` is null for
 * the prerendered shell, which renders the full unfiltered list — that is what
 * crawlers and no-JS readers get.
 */
function SkillsBrowserView({
  skills,
  featured,
  trending,
  categoriesWithCounts,
  params,
}: Props & { params: URLSearchParams | null }) {
  const pathname = usePathname()
  const category = oneOf(params?.get('category') ?? null, SKILL_CATEGORIES)
  const agent = oneOf(params?.get('agent') ?? null, SKILL_COMPATIBLE_AGENTS)
  const type = oneOf(params?.get('type') ?? null, TYPES)
  const sort: Sort = oneOf(params?.get('sort') ?? null, Object.keys(SORTS) as Sort[]) ?? 'recommended'

  // The input keeps its own state so typing never waits on a URL round-trip.
  const [query, setQuery] = useState(params?.get('q') ?? '')
  const q = query.trim()

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(window.location.search)
    if (value) next.set(key, value)
    else next.delete(key)
    const qs = next.toString()
    window.history.replaceState(null, '', qs ? `${pathname}?${qs}` : pathname)
  }

  function clearAll() {
    setQuery('')
    window.history.replaceState(null, '', pathname)
  }

  const filtered = useMemo(() => {
    let list = skills
    if (category) list = list.filter(s => s.category === category)
    if (agent) list = list.filter(s => s.compatible_with.includes(agent as SkillAgent))
    if (type) list = list.filter(s => s.type === type)
    if (q) list = list.filter(s => matchesQuery(s, q))
    if (sort === 'stars') list = [...list].sort((a, b) => (b.stars || 0) - (a.stars || 0))
    if (sort === 'updated') list = [...list].sort(byDate('last_updated'))
    if (sort === 'added') list = [...list].sort(byDate('added_at'))
    return list
  }, [skills, category, agent, type, q, sort])

  const pristine = !q && !category && !agent && !type && sort === 'recommended'
  const narrowed = Boolean(q || category || agent || type)
  const categoryLabel = category ? SKILL_CATEGORY_LABELS[category] : null

  const plural = filtered.length === 1 ? 'skill' : 'skills'
  const statusText = narrowed
    ? `${filtered.length} of ${skills.length} ${plural}` +
      (q ? ` matching "${q}"` : '') +
      (categoryLabel ? ` in ${categoryLabel}` : '') +
      (agent ? ` for ${SKILL_AGENT_LABELS[agent]}` : '')
    : `${skills.length} skills`

  return (
    <div>
      {/* Search */}
      <div className="mb-3">
        <label htmlFor="skills-search" className="sr-only">
          Search skills
        </label>
        <div className="relative">
          <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
          <input
            id="skills-search"
            type="search"
            value={query}
            onChange={e => {
              setQuery(e.target.value)
              setParam('q', e.target.value.trim())
            }}
            placeholder="Search by task, name, tag or author — try “pdf”, “seo”, “tdd”"
            className="w-full pl-10 pr-10 py-2.5 rounded-md border border-border bg-bg text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
            aria-describedby="skills-search-status"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setParam('q', '')
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary p-1 rounded"
              aria-label="Clear search"
            >
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Filters: agent, type, sort */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select
          value={agent ?? ''}
          onChange={e => setParam('agent', e.target.value)}
          className={`${SELECT_BASE} ${agent ? 'border-accent text-text-primary' : 'border-border text-text-muted'}`}
          aria-label="Works with agent"
        >
          <option value="">Any agent</option>
          {SKILL_COMPATIBLE_AGENTS.map(a => (
            <option key={a} value={a}>
              Works with {SKILL_AGENT_LABELS[a]}
            </option>
          ))}
        </select>
        <select
          value={type ?? ''}
          onChange={e => setParam('type', e.target.value)}
          className={`${SELECT_BASE} ${type ? 'border-accent text-text-primary' : 'border-border text-text-muted'}`}
          aria-label="Type"
        >
          <option value="">Any type</option>
          {TYPES.map(t => (
            <option key={t} value={t}>
              {SKILL_TYPE_LABELS[t]}s
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={e => setParam('sort', e.target.value === 'recommended' ? '' : e.target.value)}
          className={`${SELECT_BASE} ${sort !== 'recommended' ? 'border-accent text-text-primary' : 'border-border text-text-muted'}`}
          aria-label="Sort by"
        >
          {(Object.keys(SORTS) as Sort[]).map(s => (
            <option key={s} value={s}>
              {SORTS[s]}
            </option>
          ))}
        </select>
        <p id="skills-search-status" className="text-xs text-text-muted ml-1" aria-live="polite">
          {statusText}
        </p>
        {!pristine && (
          <button
            type="button"
            onClick={clearAll}
            className="text-xs text-accent hover:text-accent-hover ml-auto"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Category chips */}
      <div className="flex flex-wrap gap-2 mb-8" role="group" aria-label="Filter by category">
        <button
          type="button"
          aria-pressed={!category}
          onClick={() => setParam('category', '')}
          className={`${CHIP_BASE} ${!category ? CHIP_ACTIVE : CHIP_INACTIVE}`}
        >
          <span>All</span>
          <span className="text-xs opacity-80">({skills.length})</span>
        </button>
        {categoriesWithCounts.map(({ category: c, count }) => {
          const active = category === c
          return (
            <button
              key={c}
              type="button"
              aria-pressed={active}
              onClick={() => setParam('category', active ? '' : c)}
              className={`${CHIP_BASE} ${active ? CHIP_ACTIVE : CHIP_INACTIVE}`}
            >
              <span aria-hidden="true">{SKILL_CATEGORY_ICONS[c]}</span>
              <span>{SKILL_CATEGORY_LABELS[c]}</span>
              <span className="text-xs opacity-80">({count})</span>
            </button>
          )
        })}
      </div>

      {/* Featured + Trending — only on the pristine default view */}
      {pristine && featured.length > 0 && (
        <section aria-labelledby="featured-heading" className="mb-8">
          <div className="flex items-baseline justify-between mb-3">
            <h2 id="featured-heading" className="text-lg font-semibold text-text-primary">
              Start here
            </h2>
            <span className="text-xs text-text-muted">Editor&apos;s picks</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {featured.map(skill => (
              <SkillCard key={skill.slug} skill={skill} />
            ))}
          </div>
        </section>
      )}

      {pristine && trending.length > 0 && (
        <section aria-labelledby="trending-heading" className="mb-8">
          <div className="flex items-baseline justify-between mb-3">
            <h2 id="trending-heading" className="text-lg font-semibold text-text-primary">
              Trending
            </h2>
            <span className="text-xs text-text-muted">Most starred, pushed in the last 60 days</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {trending.map(skill => (
              <SkillCard key={skill.slug} skill={skill} />
            ))}
          </div>
        </section>
      )}

      {/* Results grid */}
      {filtered.length === 0 ? (
        <div className="border border-border rounded-md p-8 text-center bg-bg-secondary">
          <p className="text-text-primary mb-1">No skills match these filters.</p>
          <p className="text-sm text-text-muted">
            <button type="button" onClick={clearAll} className="text-accent hover:text-accent-hover">
              Clear filters
            </button>
            , or{' '}
            <a
              href="https://github.com/BbekShr/MCPpedia/issues/new"
              target="_blank"
              rel="noreferrer"
              className="text-accent hover:text-accent-hover"
            >
              suggest a skill
            </a>
            .
          </p>
        </div>
      ) : (
        <section aria-labelledby="skills-grid-heading">
          <h2
            id="skills-grid-heading"
            className="text-lg font-semibold text-text-primary mb-3 flex items-center gap-2"
          >
            {q ? 'Search results' : (categoryLabel ?? 'All skills')}
            <span className="text-xs font-normal text-text-muted">· {filtered.length}</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map(skill => (
              <SkillCard key={skill.slug} skill={skill} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function SkillsBrowserWithParams(props: Props) {
  const params = useSearchParams()
  return <SkillsBrowserView {...props} params={params} />
}

export default function SkillsBrowser(props: Props) {
  return (
    <Suspense fallback={<SkillsBrowserView {...props} params={null} />}>
      <SkillsBrowserWithParams {...props} />
    </Suspense>
  )
}
