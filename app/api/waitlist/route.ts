import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimitIp, getClientIp } from '@/lib/rate-limit'

const schema = z.object({
  email: z.email().max(320),
  product: z.enum(['watch', 'sponsor']),
  note: z.string().trim().max(500).optional(),
})

export async function POST(request: Request) {
  const rl = await rateLimitIp(getClientIp(request), 'waitlist', 3, 3600_000)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  // A cross-site form can only send simple content types, so requiring JSON
  // stops another page from adding emails with its visitors' rate budgets.
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected application/json' }, { status: 415 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { email, product, note } = parsed.data

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ ok: true })
  }

  const supabase = createAdminClient('waitlist')
  // A repeat signup is ignored, so the response never says whether an email is
  // already on the list.
  const { error } = await supabase
    .from('waitlist_signups')
    .upsert(
      { email: email.toLowerCase(), product, note: note || null },
      { onConflict: 'email,product', ignoreDuplicates: true },
    )

  // Unlike the newsletter route this reports a failed write: the count of rows
  // is the whole point of the page, so a silent drop would corrupt the test.
  if (error) {
    console.error('[waitlist] insert failed', error)
    return NextResponse.json({ error: 'Could not save signup' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
