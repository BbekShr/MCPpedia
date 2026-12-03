import Link from 'next/link'
import ServerIcon from '@/components/ServerIcon'
import { formatNumber, grade, gradeColor, Icon, SectionHeader } from './helpers'

export interface TrendingRow {
  slug: string
  name: string
  author_name: string | null
  author_github: string | null
  author_type: 'official' | 'community' | 'unknown'
  homepage_url: string | null
  score_total: number
  npm_weekly_downloads: number
  categories: string[]
}

function Row({ row, rank, max }: { row: TrendingRow; rank: number; max: number }) {
  const score = row.score_total || 0
  const publisher = row.author_name || row.author_github || '-'
  const top = rank <= 3
  // Square-root scale: the list spans two orders of magnitude, and a linear bar
  // would leave rows 4-10 as slivers nobody can compare.
  const width = max > 0 ? Math.max(4, Math.sqrt(row.npm_weekly_downloads / max) * 100) : 0
  return (
    <Link
      href={`/s/${row.slug}`}
      className="trend-row flex items-center gap-3 px-3 md:px-4 py-3 text-text-primary"
      style={{ borderBottom: '1px solid var(--border-muted)' }}
    >
      <div
        className="font-mono shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs"
        style={{
          background: top ? 'var(--accent)' : 'transparent',
          color: top ? 'var(--accent-fg)' : 'var(--text-muted)',
          fontWeight: top ? 700 : 500,
        }}
      >
        {rank}
      </div>

      <ServerIcon name={row.name} homepageUrl={row.homepage_url} authorGithub={row.author_github} size={28} />

      <div className="min-w-0 w-[42%] md:w-[30%] shrink-0">
        <div className="text-[14px] font-medium truncate">{row.name}</div>
        <div className="text-[11.5px] text-text-muted flex items-center gap-1 min-w-0">
          {row.author_type === 'official' && <Icon name="verified" size={10} />}
          <span className="truncate">{publisher}</span>
        </div>
      </div>

      <div className="hidden md:block flex-1 min-w-0">
        <div className="rounded-sm overflow-hidden" style={{ height: 8, background: 'var(--border-muted)' }}>
          <div
            style={{
              width: `${width}%`,
              height: '100%',
              background: top ? 'var(--accent)' : 'color-mix(in srgb, var(--accent) 45%, transparent)',
            }}
          />
        </div>
      </div>

      <div className="font-mono text-right ml-auto md:ml-0 md:w-[88px] shrink-0">
        <span className="text-[13.5px] font-semibold">{formatNumber(row.npm_weekly_downloads)}</span>
        <span className="text-[11px] text-text-muted">/wk</span>
      </div>

      <div
        className="font-mono font-semibold text-center shrink-0 rounded-md text-[11.5px] w-[52px] py-1"
        style={{
          color: gradeColor(score),
          background: `color-mix(in srgb, ${gradeColor(score)} 12%, transparent)`,
        }}
        title={`MCPpedia score ${score} of 100`}
      >
        {score} {grade(score)}
      </div>
    </Link>
  )
}

export default function Trending({ rows }: { rows: TrendingRow[] }) {
  const max = rows[0]?.npm_weekly_downloads ?? 0
  return (
    <section
      style={{
        padding: 'var(--section-pad) 0',
        background: 'var(--bg-secondary)',
        borderTop: '1px solid var(--border-muted)',
        borderBottom: '1px solid var(--border-muted)',
      }}
    >
      <div className="max-w-[1200px] mx-auto px-4 md:px-6">
        <SectionHeader
          eyebrow="Leaderboard"
          title="Most downloaded this week"
          desc="Weekly npm downloads, counted only when the package is published from the server's own repo. The chip is our score."
        />
        <div
          className="overflow-hidden rounded-lg bg-bg"
          style={{ border: '1px solid var(--border)' }}
        >
          {rows.map((r, i) => (
            <Row key={r.slug} row={r} rank={i + 1} max={max} />
          ))}
        </div>
      </div>
    </section>
  )
}
