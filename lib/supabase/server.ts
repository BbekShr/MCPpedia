import { createClient as createDataClient } from '@supabase/supabase-js'
import type { DataClient } from './types'
import { headers } from 'next/headers'
import { fetchSession } from '@/lib/auth/server'
import type { Session, User } from '@/lib/auth/session'

type ServerClient = DataClient & {
  auth: { getUser(): Promise<{ data: { user: User | null }; error: { message: string } | null }> }
}

/** Per-request client that acts as the signed-in visitor (or anon). */
export async function createClient(): Promise<ServerClient> {
  const url = process.env.NEXT_PUBLIC_NEON_DATA_API_URL
  const key = process.env.NEXT_PUBLIC_NEON_ANON_KEY

  if (!url || !key) {
    // Return a mock client for build time
    return createMockClient()
  }

  const cookieHeader = (await headers()).get('cookie')
  let session: Promise<Session | null> | undefined
  const getSession = () => (session ??= fetchSession(cookieHeader))

  return Object.assign(
    createDataClient(url, key, {
      // Null falls back to the anon key.
      accessToken: async () => (await getSession().catch(() => null))?.token ?? null,
    }),
    {
      auth: {
        async getUser() {
          try {
            return { data: { user: (await getSession())?.user ?? null }, error: null }
          } catch (err) {
            console.error('session check failed:', err)
            return { data: { user: null }, error: { message: String(err) } }
          }
        },
      },
    }
  ) as unknown as ServerClient
}

function createMockClient() {
  const emptyResponse = { data: null, error: null, count: null }
  const chainable = {
    select: () => chainable,
    insert: () => chainable,
    update: () => chainable,
    delete: () => chainable,
    eq: () => chainable,
    neq: () => chainable,
    contains: () => chainable,
    is: () => chainable,
    or: () => chainable,
    order: () => chainable,
    limit: () => chainable,
    range: () => chainable,
    single: () => Promise.resolve(emptyResponse),
    then: (resolve: (value: typeof emptyResponse) => void) => Promise.resolve(emptyResponse).then(resolve),
  }
  return {
    from: () => chainable,
    rpc: () => Promise.resolve(emptyResponse),
    auth: {
      getUser: () => Promise.resolve({ data: { user: null }, error: null }),
    },
  } as unknown as ServerClient
}
