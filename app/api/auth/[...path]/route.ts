import { NextResponse } from 'next/server'
import { proxyAuth } from '@/lib/auth/server'
import { getClientIp, rateLimitIp } from '@/lib/rate-limit'

// Only what the UI uses. Everything else Neon Auth offers (email sign-up,
// admin, organizations, ...) is deliberately not proxied from this origin.
const ALLOWED = new Set(['GET get-session', 'POST sign-in/social', 'POST sign-out'])

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  if (!ALLOWED.has(`${request.method} ${path}`)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  // Neon Auth sees this Worker's address, not the visitor's, so one abuser could
  // use up a limit shared by everyone. Limit sign-in starts per visitor here.
  if (path === 'sign-in/social') {
    const { allowed, retryAfter } = await rateLimitIp(getClientIp(request), 'sign-in', 20)
    if (!allowed) {
      return NextResponse.json(
        { error: 'Too many sign-in attempts. Please wait a minute and try again.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter ?? 60) } }
      )
    }
  }
  try {
    return await proxyAuth(request, path)
  } catch (err) {
    console.error('auth proxy failed:', err)
    return NextResponse.json({ error: 'Auth server unavailable' }, { status: 502 })
  }
}

export { handle as GET, handle as POST }
