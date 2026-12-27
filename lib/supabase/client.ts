import { createClient as createDataClient, type SupabaseClient } from '@supabase/supabase-js'
import { browserAuth, getSession } from '@/lib/auth/browser'

type BrowserClient = Omit<SupabaseClient, 'auth'> & { auth: typeof browserAuth }

let client: BrowserClient | undefined

/**
 * Browser client: Neon Data API for rows, Neon Auth for sign-in. One shared
 * instance, because components call this on every render and list it in effect
 * dependencies.
 */
export function createClient(): BrowserClient {
  return (client ??= Object.assign(
    createDataClient(
      // Placeholders keep env-less builds working; no request is made there.
      process.env.NEXT_PUBLIC_NEON_DATA_API_URL || 'https://placeholder.invalid',
      process.env.NEXT_PUBLIC_NEON_ANON_KEY || 'placeholder-key',
      // Null falls back to the anon key.
      { accessToken: async () => (await getSession().catch(() => null))?.token ?? null }
    ),
    { auth: browserAuth }
  ) as unknown as BrowserClient)
}
