import { z } from 'zod'
import { CATEGORIES } from '@/lib/constants'

/** A booking as the admin screen sends it. Mirrors the checks on `sponsorships`. */
export const sponsorshipSchema = z
  .object({
    sponsor_name: z.string().trim().min(1).max(80),
    headline: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(200),
    // https only: the slot links out from the homepage, so no javascript: or http:.
    url: z.url({ protocol: /^https$/ }).max(500),
    server_slug: z.string().trim().max(200).optional(),
    placement: z.enum(['home', 'category']),
    category: z.enum(CATEGORIES).optional(),
    starts_on: z.iso.date(),
    ends_on: z.iso.date(),
  })
  .refine(v => v.ends_on >= v.starts_on, { message: 'ends_on is before starts_on', path: ['ends_on'] })
  .refine(v => (v.placement === 'category') === (v.category !== undefined), {
    message: 'a category placement needs a category, and a home placement must not have one',
    path: ['category'],
  })

export type SponsorshipInput = z.infer<typeof sponsorshipSchema>

/** What the public slot receives. No dates, no stats. */
export interface PublicPlacement {
  id: string
  sponsor_name: string
  headline: string
  body: string
  server: { slug: string; name: string; score_total: number | null } | null
}

/** Today's date in UTC, the same day boundary `record_sponsorship_event` uses. */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|scrapy|httpclient|axios|node-fetch|go-http/i

/**
 * True for a request that should not count toward a sponsor's report. A missing
 * user agent counts as a bot: every browser sends one.
 */
export function isLikelyBot(userAgent: string | null): boolean {
  return !userAgent || BOT_UA.test(userAgent)
}
