/**
 * Shared, runtime-agnostic pieces of the Neon Auth (managed Better Auth)
 * integration. Imported by both browser and server code: no secrets here.
 */

export interface User {
  id: string
  email?: string
}

export interface Session {
  user: User
  /** Short-lived Neon Auth JWT, sent to the Data API so RLS sees the user. */
  token: string
  /** Token expiry, epoch milliseconds. */
  expiresAt: number
}

/**
 * Readable marker that a session cookie probably exists. The session cookie is
 * HttpOnly, so without this the browser would have to call the Worker on every
 * page view just to learn that an anonymous visitor is anonymous. It grants
 * nothing: a forged value only costs one request that returns no session.
 */
export const SESSION_HINT_COOKIE = 'mcppedia_session'

/** Epoch ms from a JWT's `exp`, or 0 if unreadable. Does NOT verify the token. */
export function tokenExpiry(token: string): number {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { exp } = JSON.parse(atob(part)) as { exp?: unknown }
    return typeof exp === 'number' ? exp * 1000 : 0
  } catch {
    return 0
  }
}

/** Read a Better Auth get-session response. Null means "signed out". */
export async function parseSessionResponse(res: Response): Promise<Session | null> {
  if (!res.ok) throw new Error(`Auth server returned ${res.status}`)
  const body = (await res.json()) as { user?: { id?: string; email?: string } } | null
  if (!body?.user?.id) return null
  const token = res.headers.get('set-auth-jwt')
  if (!token) throw new Error('Auth server returned a session without a token')
  return {
    user: { id: body.user.id, email: body.user.email },
    token,
    expiresAt: tokenExpiry(token),
  }
}

/** Only same-site relative paths may be used as a post-login destination. */
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith('/') || /^\/[/\\]/.test(next) || /[\t\r\n]/.test(next)) return '/'
  return next
}
