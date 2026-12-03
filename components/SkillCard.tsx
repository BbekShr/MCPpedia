import Link from 'next/link'
import type { Skill } from '@/lib/skills'
import {
  SKILL_AGENT_LABELS,
  SKILL_CATEGORY_ICONS,
  SKILL_CATEGORY_LABELS,
  SKILL_TYPE_LABELS,
  getInstallCommand,
  getSkillFreshness,
} from '@/lib/skills'
import { Icon } from '@/components/ui/icons'
import CopyTextButton from '@/components/CopyTextButton'

function formatNumber(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

function timeAgo(date: string): string {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(months / 12)}y ago`
}

function agentsText(skill: Skill): string {
  const names = skill.compatible_with.map(a => SKILL_AGENT_LABELS[a])
  if (names.length <= 2) return names.join(' + ')
  return `${names[0]} + ${names.length - 1} more`
}

export default function SkillCard({ skill }: { skill: Skill }) {
  const a11yLabel = `${skill.name} - ${skill.tagline}${skill.stars ? `, ${formatNumber(skill.stars)} stars` : ''}`
  const install = getInstallCommand(skill)
  const stale = getSkillFreshness(skill) === 'stale'

  return (
    <article className="group relative flex flex-col border border-border rounded-md p-4 bg-bg hover:shadow-[var(--shadow-card-hover),inset_3px_0_0_var(--accent)] hover:-translate-y-[1px] transition-all duration-150 focus-within:outline focus-within:outline-2 focus-within:outline-accent">
      <Link
        href={`/skills/${skill.slug}`}
        aria-label={a11yLabel}
        className="absolute inset-0 z-0 rounded-md"
      >
        <span className="sr-only">View {skill.name}</span>
      </Link>

      {/* Row 1: Icon + name + stars */}
      <div className="relative z-10 flex items-start gap-2.5 mb-2 pointer-events-none">
        <span className="text-xl leading-none pt-0.5" aria-hidden="true">
          {SKILL_CATEGORY_ICONS[skill.category]}
        </span>
        <h3 className="flex-1 min-w-0 font-semibold text-text-primary leading-tight text-[15px] line-clamp-2 pt-0.5">
          {skill.name}
        </h3>
        {skill.stars > 0 && (
          <span className="flex items-center gap-1 shrink-0 text-xs text-text-muted pt-1">
            <Icon name="star" size={11} filled />
            {formatNumber(skill.stars)}
          </span>
        )}
      </div>

      {/* Row 2: Badges */}
      <div className="relative z-10 flex flex-wrap items-center gap-1.5 mb-2 pointer-events-none">
        {skill.author_type === 'official' && (
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent/10 text-accent font-medium">Official</span>
        )}
        <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg-tertiary text-text-muted font-medium">
          {SKILL_TYPE_LABELS[skill.type]}
        </span>
        <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg-tertiary text-text-muted font-medium">
          {SKILL_CATEGORY_LABELS[skill.category]}
        </span>
      </div>

      {/* Row 3: Tagline */}
      <p className="relative z-10 text-sm text-text-muted mb-3 line-clamp-2 pointer-events-none">
        {skill.tagline}
      </p>

      {/* Row 4: Install command — the reason most people open this page */}
      {install && (
        <div className="relative z-10 mt-auto mb-2.5 flex items-center gap-2 rounded bg-code-bg border border-border pl-2.5 pr-1 py-1">
          <code
            className="flex-1 min-w-0 truncate text-xs text-text-primary pointer-events-none"
            title={install.command}
          >
            {install.command.split('\n')[0]}
          </code>
          <CopyTextButton text={install.command} label={`install command for ${skill.name}`} />
        </div>
      )}

      {/* Row 5: Signals */}
      <div className={`relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted pointer-events-none ${install ? '' : 'mt-auto'}`}>
        <span className="shrink-0">{agentsText(skill)}</span>
        {skill.license && skill.license !== 'NOASSERTION' && (
          <span className="shrink-0">{skill.license}</span>
        )}
        {skill.last_updated && (
          <span className={`shrink-0 ${stale ? 'text-yellow' : ''}`}>
            {stale ? 'Stale · ' : 'Updated '}
            {timeAgo(skill.last_updated)}
          </span>
        )}
      </div>
    </article>
  )
}
