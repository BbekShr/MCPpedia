/**
 * Pure helpers for `track-trending`, kept out of the bot so tests can import
 * them (the bot builds an admin client and calls `main()` at module scope).
 */

const isTrendingTag = (tag: string) => tag.startsWith('trending:')

/** `tags` without any `trending:<gain>` entry. */
export function stripTrendingTags(tags: string[] | null | undefined): string[] {
  return (tags ?? []).filter(t => !isTrendingTag(t))
}

/**
 * Rows the previous run tagged that this run did not look at, and so could not
 * re-tag or untag.
 *
 * track-trending only examines non-archived rows with `github_stars > 0` in the
 * top 500. A tagged row that is then archived, has its stars withheld by
 * update-metadata, or slips out of the top 500 leaves that query for good and
 * used to keep its `trending:<n>` tag forever: in prod 64 of 164 tagged rows
 * were such leftovers, 26 of them showing 0 stars next to a trending tag.
 */
export function staleTrendingIds(previouslyTagged: unknown, examinedThisRun: Iterable<string>): string[] {
  if (!Array.isArray(previouslyTagged)) return []
  const examined = new Set(examinedThisRun)
  return previouslyTagged.filter((id): id is string => typeof id === 'string' && !examined.has(id))
}
