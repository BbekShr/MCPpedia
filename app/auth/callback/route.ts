import { NextResponse } from 'next/server'
import { proxyAuth } from '@/lib/auth/server'
import { parseSessionResponse, safeNextPath, SESSION_HINT_COOKIE } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'

const VERIFIER = 'neon_auth_session_verifier'

// GitHub's login name is not part of what Neon Auth stores (only the numeric
// account id), so look it up once, when the profile is created. Cosmetic: a
// failure leaves github_username empty and must never block sign-in.
async function githubLogin(accountId: string): Promise<string | null> {
  if (!/^\d+$/.test(accountId)) return null
  try {
    const res = await fetch(`https://api.github.com/user/${accountId}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'mcppedia' },
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) return null
    const { login } = (await res.json()) as { login?: unknown }
    return typeof login === 'string' ? login : null
  } catch {
    return null
  }
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const safePath = safeNextPath(searchParams.get('next'))
  const verifier = searchParams.get(VERIFIER)
  const failed = () => NextResponse.redirect(`${origin}/login?error=auth`)
  if (!verifier) return failed()

  try {
    // Trade the one-time verifier for the session cookie.
    const url = new URL('/api/auth/get-session', origin)
    url.searchParams.set(VERIFIER, verifier)
    const exchanged = await proxyAuth(new Request(url, { headers: request.headers }), 'get-session')
    const cookies = exchanged.headers.getSetCookie()
    const session = await parseSessionResponse(exchanged)
    if (!session) return failed()

    // First sign-in creates the profile; every sign-in records its time.
    const admin = createAdminClient('auth-callback')
    const { data, error } = await admin
      .rpc('ensure_profile', { p_user_id: session.user.id })
      .single<{ username_set: boolean; new_github_id: string | null }>()
    if (error) throw new Error(`ensure_profile: ${error.message}`)

    if (data.new_github_id) {
      const login = await githubLogin(data.new_github_id)
      if (login) {
        await admin.from('profiles').update({ github_username: login }).eq('id', session.user.id)
      }
    }

    // Anyone who never picked a handle goes through /welcome first.
    const response = NextResponse.redirect(
      data.username_set
        ? `${origin}${safePath}`
        : `${origin}/welcome?next=${encodeURIComponent(safePath)}`
    )
    cookies.forEach((c) => response.headers.append('Set-Cookie', c))
    response.headers.append(
      'Set-Cookie',
      `${SESSION_HINT_COOKIE}=1; Path=/; Max-Age=34560000; SameSite=Lax; Secure`
    )
    return response
  } catch (err) {
    console.error('auth callback failed:', err)
    return failed()
  }
}
