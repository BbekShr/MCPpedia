'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import ScoreBadge from '@/components/ScoreBadge'
import type { PublicPlacement } from '@/lib/sponsorships'

interface Props {
  /** Omit for the homepage slot; pass a category slug for that category's slot. */
  category?: string
  className?: string
}

/**
 * One labeled paid placement, or nothing when the slot is not booked. It sits
 * beside the ranked lists, never inside them, and shows a sponsored server's
 * real score. Fetched in the browser so bookings follow their dates on cached
 * pages; that also keeps crawlers that do not run scripts out of the counts.
 */
export default function SponsoredSlot({ category, className = '' }: Props) {
  const [placement, setPlacement] = useState<PublicPlacement | null>(null)

  useEffect(() => {
    let cancelled = false
    const url = category ? `/api/placements?category=${encodeURIComponent(category)}` : '/api/placements'
    fetch(url)
      .then(r => (r.ok ? r.json() : { placements: [] }))
      .then(({ placements }: { placements: PublicPlacement[] }) => {
        if (cancelled) return
        if (placements.length === 0) {
          setPlacement(null)
          return
        }
        // Bookings that share a slot take turns.
        const chosen = placements[Math.floor(Math.random() * placements.length)]
        setPlacement(chosen)
        fetch(`/api/placements/${chosen.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          keepalive: true,
        }).catch(() => {})
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [category])

  if (!placement) return null

  return (
    <aside aria-label="Sponsored" className={className}>
      <div className="rounded-lg border border-border bg-bg-secondary p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
            Sponsored · {placement.sponsor_name}
          </span>
          <Link href="/sponsor" className="text-[11px] text-text-muted hover:text-accent">
            About sponsorship
          </Link>
        </div>
        <a
          href={`/api/placements/${placement.id}`}
          target="_blank"
          rel="sponsored nofollow noopener"
          className="group block"
        >
          <span className="text-sm font-semibold text-text-primary group-hover:text-accent">
            {placement.headline}
          </span>
          <span className="mt-1 block text-[13px] text-text-muted leading-relaxed">{placement.body}</span>
        </a>
        {placement.server && (
          <div className="mt-3 flex items-center gap-2 text-xs text-text-muted">
            {placement.server.score_total !== null && <ScoreBadge score={placement.server.score_total} />}
            <Link href={`/s/${placement.server.slug}`} className="hover:text-accent">
              {placement.server.name} on MCPpedia
            </Link>
          </div>
        )}
      </div>
    </aside>
  )
}
