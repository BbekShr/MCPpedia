import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Admin-only account metrics: how many accounts exist, how many signed up
 * recently, and how recently people have signed in.
 *
 * Deliberately NOT on the public /analytics page: /analytics is statically
 * generated for SEO and covers the MCP *ecosystem*. Account counts are
 * operational data about MCPpedia's own users, so they live behind the same
 * `profiles.role IN ('maintainer','admin')` gate as every other admin route.
 *
 * Two different sources, for two different reasons:
 *   - Signups come from `profiles.created_at`, the app's own mirror of
 *     auth.users. There is NO index on `profiles.created_at` (none in any
 *     migration), so each count here is a scan of `profiles` — acceptable at
 *     the table's current size, but not free. The 7/30/90-day totals are
 *     head-only exact counts; only the per-day chart pulls rows, and that
 *     pull is capped by PostgREST `max_rows` (see SIGNUP_ROW_CAP).
 *   - Sign-in recency comes from the `sign_in_recency()` SQL function, because
 *     the `auth` schema is not exposed through the Data API. Only the LAST
 *     sign-in per user is kept, so we report "active in the last N days",
 *     which is the honest metric that data supports. A true sign-in *trend*
 *     would need a new events table; see the note in the UI.
 */

const DAY_MS = 86_400_000

// PostgREST `max_rows` (supabase/config.toml) silently clamps every response
// to 1000 rows, the service-role client included. The per-day series is
// fetched newest-first so a clamp drops the OLDEST days, and the response
// flags it rather than drawing those days as if they were complete.
const SIGNUP_ROW_CAP = 1000

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!profile || !['maintainer', 'admin'].includes(profile.role)) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
  }

  const admin = createAdminClient('admin-users-metrics')
  const now = Date.now()

  // Total accounts (head-only exact count — transfers no rows).
  const { count: totalUsers, error: countError } = await admin
    .from('profiles')
    .select('id', { count: 'exact', head: true })

  if (countError) {
    return NextResponse.json({ error: `profiles count failed: ${countError.message}` }, { status: 500 })
  }

  // Signups over the last 90 days, bucketed by UTC day. The 90d total uses
  // the same UTC-midnight floor as the chart so the two agree; 7d/30d are
  // rolling windows from now.
  const floor = new Date(now - 89 * DAY_MS)
  floor.setUTCHours(0, 0, 0, 0)

  // Totals are head-only exact counts, so they stay correct no matter how
  // many rows the window holds (a row fetch would be clamped by max_rows).
  const countSince = (since: Date) =>
    admin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since.toISOString())

  const [c7, c30, c90, series] = await Promise.all([
    countSince(new Date(now - 7 * DAY_MS)),
    countSince(new Date(now - 30 * DAY_MS)),
    countSince(floor),
    admin
      .from('profiles')
      .select('created_at')
      .gte('created_at', floor.toISOString())
      .order('created_at', { ascending: false })
      .limit(SIGNUP_ROW_CAP),
  ])

  const signupCountError = c7.error || c30.error || c90.error
  if (signupCountError) {
    return NextResponse.json({ error: `signups count failed: ${signupCountError.message}` }, { status: 500 })
  }
  if (series.error) {
    return NextResponse.json({ error: `signups fetch failed: ${series.error.message}` }, { status: 500 })
  }

  const recentProfiles = series.data || []
  // Compare against the exact count, not the constant: the hosted project's
  // max_rows lives in the Neon console and may be lower than 1000.
  const signupsTruncated = (c90.count ?? 0) > recentProfiles.length

  // Pre-seed every day in the window at 0 so days with no signups render as a
  // real zero rather than dropping out and compressing the x-axis.
  const signupsByDay: Record<string, number> = {}
  for (let i = 0; i < 90; i++) {
    signupsByDay[new Date(floor.getTime() + i * DAY_MS).toISOString().slice(0, 10)] = 0
  }
  for (const row of recentProfiles) {
    const day = new Date(row.created_at as string).toISOString().slice(0, 10)
    if (day in signupsByDay) signupsByDay[day] += 1
  }

  // Sign-in recency (see sign_in_recency() in supabase/migrations).
  const { data: activity, error: authError } = await admin
    .rpc('sign_in_recency')
    .single<{ total: number; last_24h: number; last_7d: number; last_30d: number; never: number }>()

  return NextResponse.json({
    totalUsers: totalUsers ?? 0,
    // True when the per-day series returned fewer rows than the exact 90d count: the oldest days in
    // `signups.byDay` are then incomplete (the last7d/30d/90d counts stay exact).
    signupsTruncated,
    signups: {
      last7d: c7.count ?? 0,
      last30d: c30.count ?? 0,
      last90d: c90.count ?? 0,
      byDay: Object.entries(signupsByDay)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, count]) => ({ date, count })),
    },
    activity: authError
      ? { error: authError.message }
      : {
          scanned: activity.total,
          truncated: false,
          signedInLast24h: activity.last_24h,
          signedInLast7d: activity.last_7d,
          signedInLast30d: activity.last_30d,
          neverSignedIn: activity.never,
        },
  })
}
