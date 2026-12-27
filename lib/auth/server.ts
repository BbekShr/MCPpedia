import { parseSessionResponse, type Session } from './session'

// Neon Auth's cookies are named by the auth server; this prefix is its contract
// with first-party proxies (see @neon/auth's server handler).
const COOKIE_PREFIX = '__Secure-neon-auth.'
const SESSION_COOKIE = `${COOKIE_PREFIX}session_token=`

/** Keep only Neon Auth's own cookies, so nothing else leaves this origin. */
function authCookies(cookieHeader: string | null): string {
  return (cookieHeader ?? '')
    .split(/;\s*/)
    .filter((c) => c.startsWith(COOKIE_PREFIX))
    .join('; ')
}

/**
 * Re-scope an upstream cookie to this site. Neon Auth issues cookies for
 * cross-site use (`SameSite=None; Partitioned`); served from our own origin
 * they should be plain first-party Lax cookies.
 */
export function firstPartyCookie(setCookie: string): string {
  const kept = setCookie
    .split(/;\s*/)
    .filter((part, i) => i === 0 || !/^(domain|samesite|secure|partitioned)\b/i.test(part))
  return [...kept, 'Secure', 'SameSite=Lax'].join('; ')
}

/**
 * Forward a request to Neon Auth and return its reply as our own. `origin` is
 * passed on, so Neon Auth's trusted-domain check still applies.
 */
export async function proxyAuth(request: Request, path: string): Promise<Response> {
  const { search, origin } = new URL(request.url)
  const headers = new Headers({
    Origin: request.headers.get('origin') ?? origin,
    Cookie: authCookies(request.headers.get('cookie')),
    'x-neon-auth-proxy': 'nextjs',
  })
  for (const name of ['content-type', 'user-agent']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  const upstream = await fetch(`${process.env.NEON_AUTH_BASE_URL}/${path}${search}`, {
    method: request.method,
    headers,
    body: request.method === 'GET' ? undefined : await request.text(),
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  })

  // Replies carry a user's session: never let the edge or browser store one.
  const out = new Headers({ 'Cache-Control': 'private, no-store' })
  for (const name of ['content-type', 'set-auth-jwt']) {
    const value = upstream.headers.get(name)
    if (value) out.set(name, value)
  }
  for (const cookie of upstream.headers.getSetCookie()) {
    out.append('Set-Cookie', firstPartyCookie(cookie))
  }
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

/**
 * Validate the visitor's session cookie with Neon Auth.
 *
 * Asks the auth server every time, as Supabase's `getUser()` did, so a
 * signed-out or banned session stops working at once. Visitors with no session
 * cookie never cause a request.
 *
 * `disableRefresh`: a server render cannot pass a renewed cookie to the browser,
 * so renewing here would use up the renewal and leave the browser's cookie to
 * expire. The browser's own call through /api/auth/get-session renews instead.
 */
export async function fetchSession(cookieHeader: string | null): Promise<Session | null> {
  const cookies = authCookies(cookieHeader)
  if (!cookies.includes(SESSION_COOKIE)) return null
  const res = await fetch(`${process.env.NEON_AUTH_BASE_URL}/get-session?disableRefresh=true`, {
    headers: { Cookie: cookies },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
  return parseSessionResponse(res)
}
