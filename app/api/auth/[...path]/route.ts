import { NextResponse } from 'next/server'
import { proxyAuth } from '@/lib/auth/server'

// Only what the UI uses. Everything else Neon Auth offers (email sign-up,
// admin, organizations, ...) is deliberately not proxied from this origin.
const ALLOWED = new Set(['GET get-session', 'POST sign-in/social', 'POST sign-out'])

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  if (!ALLOWED.has(`${request.method} ${path}`)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    return await proxyAuth(request, path)
  } catch (err) {
    console.error('auth proxy failed:', err)
    return NextResponse.json({ error: 'Auth server unavailable' }, { status: 502 })
  }
}

export { handle as GET, handle as POST }
