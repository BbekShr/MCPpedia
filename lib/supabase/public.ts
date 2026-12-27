import { createClient } from '@supabase/supabase-js'
import type { DataClient } from './types'

/**
 * Public read-only Supabase client for use in Server Components that render
 * publicly cached/ISR pages.
 *
 * IMPORTANT — SEO:
 * Do NOT use `lib/supabase/server.ts#createClient()` on pages that should be
 * indexed by search engines. That client reads `cookies()` from `next/headers`,
 * which forces Next.js into dynamic rendering and emits the response header
 * `cache-control: private, no-cache, no-store, max-age=0, must-revalidate`.
 * Google treats `no-store` as a strong "do not index" signal — it caused
 * ~1k pages on mcppedia.org to drop out of the index.
 *
 * This client uses the public anon key and no session — it never
 * calls `next/headers#cookies()`, so pages stay statically generated /
 * ISR-cacheable and the host emits a proper public cache header.
 *
 * Use this for any page that:
 *   - Renders public catalog data (servers, categories, comparisons, guides)
 *   - Sets `export const revalidate = <seconds>`
 *   - Does NOT need to know who the visitor is during SSR
 *
 * Personalised UI (vote state, edit buttons, "my favorites") should be moved
 * into a Client Component that fetches via `/api/*` after hydration.
 *
 * The return type is identical to `lib/supabase/server.ts#createClient()`,
 * so existing query call-sites work unchanged — just swap the import and drop
 * the `await`.
 */
export function createPublicClient(): DataClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_NEON_DATA_API_URL
  const supabaseKey = process.env.NEXT_PUBLIC_NEON_ANON_KEY

  if (!supabaseUrl || !supabaseKey) {
    return createMockClient()
  }

  // No session handling at all, so the page is never promoted to dynamic
  // rendering. Anonymous SSR reads only.
  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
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
    gt: () => chainable,
    gte: () => chainable,
    lt: () => chainable,
    lte: () => chainable,
    contains: () => chainable,
    overlaps: () => chainable,
    is: () => chainable,
    or: () => chainable,
    ilike: () => chainable,
    in: () => chainable,
    not: () => chainable,
    order: () => chainable,
    limit: () => chainable,
    range: () => chainable,
    single: () => Promise.resolve(emptyResponse),
    maybeSingle: () => Promise.resolve(emptyResponse),
    then: (resolve: (value: typeof emptyResponse) => void) =>
      Promise.resolve(emptyResponse).then(resolve),
  }
  return {
    from: () => chainable,
    rpc: () => Promise.resolve(emptyResponse),
  } as unknown as DataClient
}
