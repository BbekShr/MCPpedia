/**
 * Auth-key probe. The Neon Data API trusts exactly one JWKS URL, so ours lists
 * two keys: Neon Auth's own (signed-in users) and MCPpedia's (anon and
 * service-role tokens). Neon could replace its key without telling us, and every
 * signed-in request would then get a 401, so fail loudly if a live Neon Auth key
 * is missing from the published list. The fix is in docs/NEON.md.
 */
async function keyIds(url: string): Promise<string[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${url} returned ${res.status}`)
  const { keys } = (await res.json()) as { keys?: { kid?: string }[] }
  const ids = (keys ?? []).flatMap((k) => k.kid ?? [])
  if (ids.length === 0) throw new Error(`${url} lists no keys`)
  return ids
}

async function main() {
  const { NEON_AUTH_BASE_URL, NEON_JWKS_URL } = process.env
  if (!NEON_AUTH_BASE_URL || !NEON_JWKS_URL) {
    throw new Error('Missing NEON_AUTH_BASE_URL or NEON_JWKS_URL')
  }
  const [live, published] = await Promise.all([
    keyIds(`${NEON_AUTH_BASE_URL}/.well-known/jwks.json`),
    keyIds(NEON_JWKS_URL),
  ])
  const missing = live.filter((id) => !published.includes(id))
  if (missing.length > 0) {
    throw new Error(`Neon Auth keys missing from the published list: ${missing.join(', ')}. See docs/NEON.md.`)
  }
  console.log(`OK: all ${live.length} Neon Auth key(s) are published.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
