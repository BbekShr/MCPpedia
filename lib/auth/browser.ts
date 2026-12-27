import { parseSessionResponse, SESSION_HINT_COOKIE, type Session, type User } from './session'

type AuthError = { message: string }
type Listener = (event: string, session: Session | null) => void

// Renew slightly early so a token cannot expire in flight.
const EXPIRY_MARGIN_MS = 60_000
const RETRY_MS = 1_000

let current: Session | null = null
let pending: Promise<Session | null> | null = null
const listeners = new Set<Listener>()

const hasHint = () =>
  document.cookie.split('; ').some((c) => c.startsWith(`${SESSION_HINT_COOKIE}=`))

const notify = (event: string, session: Session | null) =>
  listeners.forEach((l) => l(event, session))

// Tells other tabs who is signed in (a user id, or null), so none keeps showing
// or using the previous account.
const channel =
  typeof document !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('mcppedia-auth')
    : null
if (channel) {
  channel.onmessage = ({ data }: MessageEvent<string | null>) => {
    if (data === (current?.user.id ?? null)) return
    current = null
    if (data === null) return notify('SIGNED_OUT', null)
    getSession().then(
      (session) => session && notify('SIGNED_IN', session),
      () => {}
    )
  }
}

function clear() {
  current = null
  document.cookie = `${SESSION_HINT_COOKIE}=; path=/; max-age=0`
}

/** The current session, from memory while its token is fresh. */
export async function getSession(): Promise<Session | null> {
  if (typeof document === 'undefined' || !hasHint()) return null
  if (current && current.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return current
  // This call is also what keeps people signed in: Neon Auth extends the session
  // and renews its cookie on the way through.
  pending ??= fetch('/api/auth/get-session', { cache: 'no-store' })
    .then(parseSessionResponse)
    .then((session) => {
      if (session) {
        current = session
        channel?.postMessage(session.user.id)
      } else clear()
      return session
    })
    .finally(() => {
      pending = null
    })
  return pending
}

/**
 * The slice of the Supabase auth API this app uses, backed by Neon Auth, so
 * components keep calling `supabase.auth.*`.
 */
export const browserAuth = {
  async getUser(): Promise<{ data: { user: User | null }; error: AuthError | null }> {
    try {
      return { data: { user: (await getSession())?.user ?? null }, error: null }
    } catch (err) {
      return { data: { user: null }, error: { message: String(err) } }
    }
  },

  onAuthStateChange(listener: Listener) {
    listeners.add(listener)
    // Retry once: listeners read null as "signed out", so one network blip must
    // not show a signed-in person the sign-in prompt.
    getSession()
      .catch(() => new Promise((r) => setTimeout(r, RETRY_MS)).then(getSession))
      .catch(() => null)
      .then((session) => {
        if (listeners.has(listener)) listener('INITIAL_SESSION', session)
      })
    return { data: { subscription: { unsubscribe: () => void listeners.delete(listener) } } }
  },

  async signInWithOAuth({
    provider,
    options,
  }: {
    provider: 'github' | 'google'
    options: { redirectTo: string }
  }): Promise<{ error: AuthError | null }> {
    try {
      const res = await fetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          callbackURL: options.redirectTo,
          errorCallbackURL: `${window.location.origin}/login?error=auth`,
          disableRedirect: true,
        }),
      })
      const body = (await res.json().catch(() => null)) as { url?: string } | null
      if (!res.ok || !body?.url) return { error: { message: `Sign-in failed (${res.status})` } }
      window.location.assign(body.url)
      return { error: null }
    } catch (err) {
      return { error: { message: String(err) } }
    }
  },

  async signOut(): Promise<{ error: AuthError | null }> {
    try {
      const res = await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) return { error: { message: `Sign-out failed (${res.status})` } }
    } catch (err) {
      return { error: { message: String(err) } }
    }
    clear()
    channel?.postMessage(null)
    notify('SIGNED_OUT', null)
    return { error: null }
  },
}
