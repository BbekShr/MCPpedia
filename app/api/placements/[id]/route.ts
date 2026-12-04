import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimitIp, getClientIp } from '@/lib/rate-limit'
import { isLikelyBot, utcToday } from '@/lib/sponsorships'
import { SITE_URL } from '@/lib/constants'

const idSchema = z.uuid()

/** Counts one event unless the caller looks automated or is over the per-IP budget. */
async function record(request: Request, id: string, kind: 'view' | 'click') {
  if (isLikelyBot(request.headers.get('user-agent'))) return
  const rl = await rateLimitIp(getClientIp(request), `placement-${kind}`, 30, 60_000)
  if (!rl.allowed) return
  const { error } = await createAdminClient('placements').rpc('record_sponsorship_event', {
    p_id: id,
    p_kind: kind,
  })
  if (error) console.error(`[placements] ${kind} not recorded`, error)
}

/**
 * GET /api/placements/:id — the slot's link. Counts the click, then sends the
 * visitor to the sponsor. The destination is read from the booking, never from
 * the request, so this cannot be used as an open redirect.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = idSchema.safeParse((await params).id)
  if (!id.success || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.redirect(`${SITE_URL}/sponsor`, 302)
  }

  // Only a live booking redirects, so switching one off also retires its link.
  const today = utcToday()
  const { data } = await createAdminClient('placements')
    .from('sponsorships')
    .select('url')
    .eq('id', id.data)
    .eq('active', true)
    .lte('starts_on', today)
    .gte('ends_on', today)
    .maybeSingle()
  if (!data) return NextResponse.redirect(`${SITE_URL}/sponsor`, 302)

  // Count only a person following the link. An <img> or fetch pointed at this
  // URL from another site sends a different Sec-Fetch-Mode, and would otherwise
  // add a click for every visitor to that site.
  if (request.headers.get('sec-fetch-mode') === 'navigate') {
    await record(request, id.data, 'click')
  }
  return NextResponse.redirect(data.url, 302)
}

/** POST /api/placements/:id — the slot was shown to a visitor. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // A cross-site form can only send simple content types, so requiring JSON
  // stops another page from running up a sponsor's view count.
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected application/json' }, { status: 415 })
  }
  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  if (process.env.SUPABASE_SERVICE_ROLE_KEY) await record(request, id.data, 'view')
  return new NextResponse(null, { status: 204 })
}
