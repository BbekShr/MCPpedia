import { describe, it, expect } from 'vitest'
import { isServerIndexable, INDEXABLE_FIELD_LIST, INDEX_MIN_STARS, INDEX_MIN_WEEKLY_DOWNLOADS } from '../seo'

// The gate that decides which catalog rows are submitted to Google. Both the
// meta robots tag and the sitemap read it, so these cases are the contract that
// keeps the two in agreement.
describe('isServerIndexable', () => {
  const adopted = { description: 'Queries Postgres over MCP.', github_stars: INDEX_MIN_STARS }

  it('rejects an empty registry stub', () => {
    expect(isServerIndexable({})).toBe(false)
  })

  it('accepts a described server at the star floor', () => {
    expect(isServerIndexable(adopted)).toBe(true)
  })

  it('rejects a described server just under the star floor', () => {
    expect(isServerIndexable({ ...adopted, github_stars: INDEX_MIN_STARS - 1 })).toBe(false)
  })

  it('rejects a description alone: the enrichment bot gives nearly every row one', () => {
    expect(isServerIndexable({ description: 'Queries Postgres over MCP.' })).toBe(false)
    expect(isServerIndexable({ description: 'Queries Postgres over MCP.', github_stars: null })).toBe(false)
  })

  it('rejects stars without a description', () => {
    expect(isServerIndexable({ github_stars: 5000 })).toBe(false)
    expect(isServerIndexable({ github_stars: 5000, description: '   \n\t ' })).toBe(false)
  })

  it('accepts a reviewed server with no stars', () => {
    expect(isServerIndexable({ review_count: 1 })).toBe(true)
  })

  it('accepts a community-verified server with no stars', () => {
    expect(isServerIndexable({ community_verified: true })).toBe(true)
  })

  it('accepts a verified publisher with no repo to star', () => {
    expect(isServerIndexable({ publisher_verified: true, github_stars: null })).toBe(true)
  })

  describe('downloads', () => {
    const context7 = {
      description: 'Current library docs in the prompt.',
      github_stars: 0,
      github_url: 'https://github.com/upstash/context7',
      npm_package: '@upstash/context7-mcp',
      npm_weekly_downloads: INDEX_MIN_WEEKLY_DOWNLOADS,
    }

    it('accepts a starless server whose own package is downloaded', () => {
      expect(isServerIndexable(context7)).toBe(true)
    })

    it('rejects it below the floor, without a description, or when archived', () => {
      expect(isServerIndexable({ ...context7, npm_weekly_downloads: INDEX_MIN_WEEKLY_DOWNLOADS - 1 })).toBe(false)
      expect(isServerIndexable({ ...context7, description: ' ' })).toBe(false)
      expect(isServerIndexable({ ...context7, is_archived: true })).toBe(false)
    })

    it("ignores downloads of somebody else's package", () => {
      expect(isServerIndexable({ ...context7, npm_package: 'wrangler', npm_weekly_downloads: 20_000_000 })).toBe(false)
      expect(isServerIndexable({ ...context7, npm_package: null })).toBe(false)
    })

    it('ignores an own package that is not an MCP server', () => {
      expect(isServerIndexable({
        ...context7,
        github_url: 'https://github.com/color-js/color-space',
        npm_package: 'color-space',
      })).toBe(false)
    })
  })

  it('rejects archived servers regardless of how good they look', () => {
    expect(
      isServerIndexable({
        is_archived: true,
        description: 'A well documented, popular server.',
        github_stars: 9000,
        review_count: 12,
        community_verified: true,
        publisher_verified: true,
      }),
    ).toBe(false)
  })

  it('exposes every field it reads so callers can select them', () => {
    expect([...INDEXABLE_FIELD_LIST].sort()).toEqual(
      ['community_verified', 'description', 'github_stars', 'github_url', 'is_archived', 'npm_package', 'npm_weekly_downloads', 'publisher_verified', 'review_count'].sort(),
    )
  })
})
