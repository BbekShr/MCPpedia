import { withRetry } from './retry'

/**
 * PostgREST's code for `.single()` matching zero rows. Neon's Data API answers
 * 200 with null data and no error instead; both mean the row does not exist.
 */
const NO_ROWS = 'PGRST116'

/**
 * Await a `.single()` query and return its row, or null when the row does not
 * exist. Any other error is retried once, then thrown.
 *
 * Cached (ISR) pages need the distinction. Reading a failed query as "no such
 * row" renders notFound(), and that 404 is then cached for the page's whole
 * `revalidate` window. A thrown error is never cached, so the next request
 * tries again and an existing cached copy keeps being served.
 */
export async function fetchRow<T>(
  query: () => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>,
  label: string,
): Promise<T | null> {
  return withRetry(async () => {
    const { data, error } = await query()
    if (error && error.code !== NO_ROWS) throw new Error(`${label} query failed: ${error.message}`)
    return data
  }, { retries: 1 })
}
