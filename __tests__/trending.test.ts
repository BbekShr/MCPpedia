import { describe, it, expect } from 'vitest'
import { staleTrendingIds, stripTrendingTags } from '@/bots/lib/trending'

describe('stripTrendingTags', () => {
  it('removes only trending:<gain> tags', () => {
    expect(stripTrendingTags(['ai', 'trending:272', 'trending-tools', 'trending:10'])).toEqual(['ai', 'trending-tools'])
    expect(stripTrendingTags(null)).toEqual([])
  })
})

describe('staleTrendingIds', () => {
  // dsh-mcp-client was tagged trending:272, then update-metadata withheld its
  // stars; with github_stars = 0 it never matched the candidate query again
  // and kept the tag.
  it('returns previously tagged rows this run did not examine', () => {
    expect(staleTrendingIds(['a', 'b', 'c'], ['b', 'x'])).toEqual(['a', 'c'])
  })

  it('returns nothing when there is no previous run or its summary is malformed', () => {
    expect(staleTrendingIds(undefined, ['a'])).toEqual([])
    expect(staleTrendingIds('a,b', ['a'])).toEqual([])
    expect(staleTrendingIds([1, null, 'a'], [])).toEqual(['a'])
  })
})
