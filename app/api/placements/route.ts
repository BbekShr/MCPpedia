import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { CATEGORIES, type Category } from '@/lib/constants'
import { utcToday, type PublicPlacement } from '@/lib/sponsorships'

// The slot is fetched by the browser instead of rendered into the page, so a
// booking starts and ends on its dates without waiting for an ISR page (some
// are cached for 30 days) to rebuild.
const HEADERS = { 'Cache-Control': 'public, max-age=300' }
// High enough that every booking in a slot gets its turn; the slot picks one at random.
const MAX_PER_SLOT = 20

/**
 * GET /api/placements            → live homepage placements
 * GET /api/placements?category=x → live placements for one category
 */
export async function GET(request: Request) {
  const category = new URL(request.url).searchParams.get('category')
  if (category !== null && !CATEGORIES.includes(category as Category)) {
    return NextResponse.json({ error: 'Unknown category' }, { status: 400 })
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ placements: [] }, { headers: HEADERS })
  }

  const supabase = createAdminClient('placements')
  const today = utcToday()
  let query = supabase
    .from('sponsorships')
    .select('id, sponsor_name, headline, body, server_slug')
    .eq('active', true)
    .lte('starts_on', today)
    .gte('ends_on', today)
    .order('created_at', { ascending: true })
    .limit(MAX_PER_SLOT)
  query = category === null ? query.eq('placement', 'home') : query.eq('placement', 'category').eq('category', category)

  const { data: rows, error } = await query
  if (error) {
    // An empty slot is the right failure: the page works without it.
    console.error('[placements] read failed', error)
    return NextResponse.json({ placements: [] })
  }

  const slugs = (rows ?? []).flatMap(r => (r.server_slug ? [r.server_slug] : []))
  const servers = new Map<string, { slug: string; name: string; score_total: number | null }>()
  if (slugs.length > 0) {
    const { data, error: serverError } = await supabase
      .from('servers')
      .select('slug, name, score_total')
      .in('slug', slugs)
    if (serverError) console.error('[placements] server read failed', serverError)
    for (const s of data ?? []) servers.set(s.slug, s)
  }

  const placements: PublicPlacement[] = (rows ?? []).map(r => ({
    id: r.id,
    sponsor_name: r.sponsor_name,
    headline: r.headline,
    body: r.body,
    server: (r.server_slug && servers.get(r.server_slug)) || null,
  }))

  return NextResponse.json({ placements }, { headers: HEADERS })
}
