import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimitUser } from '@/lib/rate-limit'
import { sponsorshipSchema } from '@/lib/sponsorships'

const toggleSchema = z.object({ id: z.uuid(), active: z.boolean() })

/**
 * Bookings put an outbound link on the homepage, so this is admin-only, not
 * maintainer: the same bar as changing roles.
 */
async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') {
    return { error: NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }) }
  }
  return { user }
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

/** Every booking, newest first, with its total views and clicks. */
export async function GET() {
  const auth = await requireAdmin()
  if (auth.error) return auth.error

  const admin = createAdminClient('admin-sponsorships')
  const [bookings, stats] = await Promise.all([
    admin.from('sponsorships').select('*').order('created_at', { ascending: false }).limit(200),
    admin.from('sponsorship_totals').select('sponsorship_id, views, clicks'),
  ])
  if (bookings.error || stats.error) {
    console.error('[admin-sponsorships] read failed', bookings.error ?? stats.error)
    return NextResponse.json({ error: 'Could not load sponsorships' }, { status: 500 })
  }

  const totals = new Map(stats.data.map(t => [t.sponsorship_id, { views: t.views, clicks: t.clicks }]))

  return NextResponse.json({
    sponsorships: bookings.data.map(b => ({ ...b, ...(totals.get(b.id) ?? { views: 0, clicks: 0 }) })),
  })
}

/** Create a booking. */
export async function POST(request: Request) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const rl = await rateLimitUser(auth.user.id, 'sponsorship-write', 60, 3600_000)
  if (!rl.allowed) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const parsed = sponsorshipSchema.safeParse(await readJson(request))
  if (!parsed.success) return NextResponse.json({ error: z.flattenError(parsed.error) }, { status: 400 })

  const admin = createAdminClient('admin-sponsorships')
  const { server_slug, category, ...rest } = parsed.data

  if (server_slug) {
    const { data: server, error } = await admin.from('servers').select('slug').eq('slug', server_slug).maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not check the server' }, { status: 500 })
    if (!server) return NextResponse.json({ error: `No server with slug "${server_slug}"` }, { status: 400 })
  }

  const { data, error } = await admin
    .from('sponsorships')
    .insert({ ...rest, server_slug: server_slug || null, category: category ?? null })
    .select('id')
    .single()
  if (error) {
    console.error('[admin-sponsorships] insert failed', error)
    return NextResponse.json({ error: 'Could not save the booking' }, { status: 500 })
  }
  return NextResponse.json({ id: data.id })
}

/** Switch a booking on or off. */
export async function PATCH(request: Request) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const rl = await rateLimitUser(auth.user.id, 'sponsorship-write', 60, 3600_000)
  if (!rl.allowed) return NextResponse.json({ error: 'Rate limited' }, { status: 429 })

  const parsed = toggleSchema.safeParse(await readJson(request))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const { data, error } = await createAdminClient('admin-sponsorships')
    .from('sponsorships')
    .update({ active: parsed.data.active })
    .eq('id', parsed.data.id)
    .select('id')
  if (error) {
    console.error('[admin-sponsorships] update failed', error)
    return NextResponse.json({ error: 'Could not update the booking' }, { status: 500 })
  }
  if (data.length === 0) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
