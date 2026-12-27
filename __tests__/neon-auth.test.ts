import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpcSingle = vi.fn()
const profileUpdate = vi.fn(() => ({ eq: () => Promise.resolve({ error: null }) }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: () => ({ single: rpcSingle }),
    from: () => ({ update: profileUpdate }),
  }),
}))

const rateLimitIp = vi.fn()
vi.mock('@/lib/rate-limit', async (original) => ({
  ...(await original<typeof import('@/lib/rate-limit')>()),
  rateLimitIp: (...args: unknown[]) => rateLimitIp(...args),
}))

import { GET as callback } from '@/app/auth/callback/route'
import { GET as proxyGet, POST as proxyPost } from '@/app/api/auth/[...path]/route'
import { fetchSession, firstPartyCookie } from '@/lib/auth/server'
import { safeNextPath, tokenExpiry } from '@/lib/auth/session'

const jwt = `h.${btoa(JSON.stringify({ exp: 2_000_000_000 }))}.s`
const fetchMock = vi.fn()

function sessionReply(body: unknown = { user: { id: 'user-1', email: 'a@example.invalid' } }) {
  const headers = new Headers({ 'content-type': 'application/json', 'set-auth-jwt': jwt })
  headers.append('Set-Cookie', '__Secure-neon-auth.session_token=abc%3D; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=None; Partitioned')
  return new Response(JSON.stringify(body), { headers })
}

beforeEach(() => {
  process.env.NEON_AUTH_BASE_URL = 'https://auth.example.invalid/auth'
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpcSingle.mockResolvedValue({ data: { username_set: true, new_github_id: null }, error: null })
  rateLimitIp.mockResolvedValue({ allowed: true, remaining: 1 })
})
afterEach(() => {
  delete process.env.NEON_AUTH_BASE_URL
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchMock.mockReset()
  rpcSingle.mockReset()
  profileUpdate.mockClear()
})

describe('safeNextPath', () => {
  it.each(['/s/github?tab=1', '/'])('keeps %s', (p) => expect(safeNextPath(p)).toBe(p))
  it.each([null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example'])(
    'rejects %j',
    (p) => expect(safeNextPath(p)).toBe('/')
  )
})

it('tokenExpiry reads exp and treats junk as expired', () => {
  expect(tokenExpiry(jwt)).toBe(2_000_000_000_000)
  expect(tokenExpiry('junk')).toBe(0)
})

it('firstPartyCookie keeps the value and HttpOnly but drops cross-site scoping', () => {
  const out = firstPartyCookie('n=a%3D; Domain=neon.tech; Path=/; HttpOnly; Secure; SameSite=None; Partitioned')
  expect(out).toBe('n=a%3D; Path=/; HttpOnly; Secure; SameSite=Lax')
})

describe('fetchSession', () => {
  it('makes no request for anonymous visitors', async () => {
    expect(await fetchSession(null)).toBeNull()
    expect(await fetchSession('theme=dark; x__Secure-neon-auth.session_token=1')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends only Neon Auth cookies upstream', async () => {
    fetchMock.mockResolvedValue(sessionReply())
    const s = await fetchSession('theme=dark; __Secure-neon-auth.session_token=abc%3D; other=1')
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/get-session\?disableRefresh=true$/)
    expect(fetchMock.mock.calls[0][1].headers.Cookie).toBe('__Secure-neon-auth.session_token=abc%3D')
    expect(s).toMatchObject({ user: { id: 'user-1' }, token: jwt })
  })

  it('returns null for a revoked session', async () => {
    fetchMock.mockResolvedValue(new Response('null'))
    expect(await fetchSession('__Secure-neon-auth.session_token=abc')).toBeNull()
  })
})

describe('/api/auth proxy', () => {
  const call = (handler: typeof proxyGet, method: string, path: string) =>
    handler(new Request(`https://mcppedia.org/api/auth/${path}`, { method, body: method === 'POST' ? '{}' : undefined }), {
      params: Promise.resolve({ path: path.split('/') }),
    })

  it('refuses endpoints the UI does not use', async () => {
    expect((await call(proxyPost, 'POST', 'sign-up/email')).status).toBe(404)
    expect((await call(proxyGet, 'GET', 'admin/list-users')).status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('limits sign-in starts per visitor without calling Neon Auth', async () => {
    rateLimitIp.mockResolvedValue({ allowed: false, remaining: 0, retryAfter: 42 })
    const res = await call(proxyPost, 'POST', 'sign-in/social')
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('42')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never lets a session response be cached', async () => {
    fetchMock.mockResolvedValue(sessionReply())
    const res = await call(proxyGet, 'GET', 'get-session')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('set-auth-jwt')).toBe(jwt)
  })
})

describe('/auth/callback', () => {
  const visit = (query: string) =>
    callback(new Request(`https://mcppedia.org/auth/callback?${query}`, {
      headers: { cookie: '__Secure-neon-auth.session_challenge=c' },
    }))
  const verifier = 'neon_auth_session_verifier=v1'

  it('signs in, sets the session and hint cookies, and returns to the page', async () => {
    fetchMock.mockResolvedValue(sessionReply())
    const res = await visit(`next=%2Fs%2Fgithub&${verifier}`)
    expect(String(fetchMock.mock.calls[0][0])).toContain(`/get-session?${verifier}`)
    expect(res.headers.get('location')).toBe('https://mcppedia.org/s/github')
    const cookies = res.headers.getSetCookie().join('\n')
    expect(cookies).toContain('__Secure-neon-auth.session_token=abc%3D')
    expect(cookies).toContain('mcppedia_session=1')
  })

  it('sends new users to /welcome and records their GitHub login', async () => {
    rpcSingle.mockResolvedValue({ data: { username_set: false, new_github_id: '583231' }, error: null })
    fetchMock.mockResolvedValueOnce(sessionReply()).mockResolvedValueOnce(Response.json({ login: 'octocat' }))
    const res = await visit(`next=%2Fsubmit&${verifier}`)
    expect(res.headers.get('location')).toBe('https://mcppedia.org/welcome?next=%2Fsubmit')
    expect(profileUpdate).toHaveBeenCalledWith({ github_username: 'octocat' })
  })

  it.each([
    ['no verifier', 'next=%2F', null, null],
    ['no session', verifier, null, null],
    ['profile failure', verifier, { user: { id: 'user-1' } }, { message: 'boom' }],
  ])('fails closed with no cookies on %s', async (_name, query, body, error) => {
    fetchMock.mockResolvedValue(sessionReply(body))
    rpcSingle.mockResolvedValue({ data: null, error })
    const res = await visit(query)
    expect(res.headers.get('location')).toBe('https://mcppedia.org/login?error=auth')
    expect(res.headers.getSetCookie()).toEqual([])
  })
})
