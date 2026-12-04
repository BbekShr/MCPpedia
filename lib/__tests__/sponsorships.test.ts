import { describe, it, expect } from 'vitest'
import { sponsorshipSchema, isLikelyBot, utcToday } from '@/lib/sponsorships'

const base = {
  sponsor_name: 'Acme',
  headline: 'Acme MCP',
  body: 'Hosted MCP servers.',
  url: 'https://acme.example/mcp',
  placement: 'home',
  starts_on: '2026-12-10',
  ends_on: '2026-12-31',
}

describe('sponsorshipSchema', () => {
  it('accepts a homepage booking', () => {
    expect(sponsorshipSchema.safeParse(base).success).toBe(true)
  })

  it('accepts a category booking with a known category', () => {
    expect(sponsorshipSchema.safeParse({ ...base, placement: 'category', category: 'data' }).success).toBe(true)
  })

  it.each(['http://acme.example', 'javascript:alert(1)', 'data:text/html,x', '//acme.example'])(
    'rejects the non-https link %s',
    url => {
      expect(sponsorshipSchema.safeParse({ ...base, url }).success).toBe(false)
    },
  )

  it('rejects a category booking without a category', () => {
    expect(sponsorshipSchema.safeParse({ ...base, placement: 'category' }).success).toBe(false)
  })

  it('rejects a homepage booking that names a category', () => {
    expect(sponsorshipSchema.safeParse({ ...base, category: 'data' }).success).toBe(false)
  })

  it('rejects an unknown category', () => {
    expect(sponsorshipSchema.safeParse({ ...base, placement: 'category', category: 'nope' }).success).toBe(false)
  })

  it('rejects an end date before the start date', () => {
    expect(sponsorshipSchema.safeParse({ ...base, ends_on: '2026-12-01' }).success).toBe(false)
  })

  it('accepts a one-day booking', () => {
    expect(sponsorshipSchema.safeParse({ ...base, ends_on: base.starts_on }).success).toBe(true)
  })
})

describe('isLikelyBot', () => {
  it('treats a missing user agent as a bot', () => {
    expect(isLikelyBot(null)).toBe(true)
    expect(isLikelyBot('')).toBe(true)
  })

  it.each(['Googlebot/2.1', 'curl/8.4.0', 'python-requests/2.31', 'Mozilla/5.0 HeadlessChrome/120'])(
    'flags %s',
    ua => {
      expect(isLikelyBot(ua)).toBe(true)
    },
  )

  it('does not flag a desktop browser', () => {
    expect(
      isLikelyBot('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0 Safari/537.36'),
    ).toBe(false)
  })
})

describe('utcToday', () => {
  it('uses the UTC day, not the local one', () => {
    expect(utcToday(new Date('2026-12-04T23:59:59Z'))).toBe('2026-12-04')
    expect(utcToday(new Date('2026-12-05T00:00:00Z'))).toBe('2026-12-05')
  })
})
