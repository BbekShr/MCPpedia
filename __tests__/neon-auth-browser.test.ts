// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const jwt = `h.${btoa(JSON.stringify({ exp: 2_000_000_000 }))}.s`
const fetchMock = vi.fn()
const load = async () => (await import('@/lib/auth/browser')).browserAuth

beforeEach(() => {
  vi.resetModules()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  document.cookie = 'mcppedia_session=1; path=/'
})
afterEach(() => vi.unstubAllGlobals())

const signedIn = () => new Response(JSON.stringify({ user: { id: 'u1' } }), { headers: { 'set-auth-jwt': jwt } })

it('anonymous visitors cost no request', async () => {
  document.cookie = 'mcppedia_session=; path=/; max-age=0'
  expect((await (await load()).getUser()).data.user).toBeNull()
  expect(fetchMock).not.toHaveBeenCalled()
})

it('shares one request between concurrent and later callers', async () => {
  fetchMock.mockImplementation(async () => signedIn())
  const auth = await load()
  await Promise.all([auth.getUser(), auth.getUser()])
  expect((await auth.getUser()).data.user?.id).toBe('u1')
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('drops the hint once the session is gone', async () => {
  fetchMock.mockResolvedValue(new Response('null'))
  await (await load()).getUser()
  expect(document.cookie).not.toContain('mcppedia_session')
})

it('reports an outage as an error, not as signed out for good', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => signedIn())
  const auth = await load()
  expect((await auth.getUser()).error).not.toBeNull()
  expect((await auth.getUser()).data.user?.id).toBe('u1')
})

it('tells listeners about sign-in state and sign-out', async () => {
  fetchMock.mockImplementation(async () => signedIn())
  const auth = await load()
  const seen: string[] = []
  auth.onAuthStateChange((event, s) => seen.push(`${event}:${s?.user.id ?? '-'}`))
  await vi.waitFor(() => expect(seen).toEqual(['INITIAL_SESSION:u1']))
  await auth.signOut()
  expect(seen).toEqual(['INITIAL_SESSION:u1', 'SIGNED_OUT:-'])
})
