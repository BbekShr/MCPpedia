/**
 * Weekly npm downloads, or null when npm did not answer.
 *
 * Callers must keep the stored figure on null. Downloads decide whether a page
 * is indexable (lib/seo.tsx), so storing 0 for a rate-limited request would drop
 * a popular server out of Google. A 404 is a real answer: no such package.
 */
export async function fetchNpmDownloads(packageName: string): Promise<number | null> {
  try {
    const res = await fetch(
      `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`
    )
    if (res.status === 404) return 0
    if (!res.ok) return null
    const data = await res.json()
    return typeof data.downloads === 'number' ? data.downloads : null
  } catch {
    return null
  }
}
