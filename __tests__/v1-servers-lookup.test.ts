import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// GET /api/v1/servers?npm_package= / pip_package= / remote_host= — the exact-match
// lookups behind `mcppedia audit`. The property under test: a row is returned
// only when its repo corroborates the package, never because it claims it.
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  rateLimitIp: vi.fn().mockResolvedValue({ allowed: true, remaining: 10 }),
  getClientIp: vi.fn().mockReturnValue('1.2.3.4'),
}))

import { createClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/servers/route'

interface Call { columns: string; ops: [string, ...unknown[]][] }
let calls: Call[]

/** Minimal PostgREST builder: records every call, resolves with `answer(call)`. */
function mockDb(answer: (call: Call) => unknown[]) {
  calls = []
  const from = () => ({
    select(columns: string) {
      const call: Call = { columns, ops: [] }
      calls.push(call)
      const builder: Record<string, unknown> = {
        then: (resolve: (v: unknown) => unknown) => resolve({ data: answer(call), error: null, count: null }),
      }
      for (const op of ['eq', 'in', 'or', 'order', 'limit', 'contains', 'gte', 'gt', 'range']) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args])
          return builder
        }
      }
      return builder
    },
  })
  vi.mocked(createClient).mockResolvedValue({ from } as never)
}

const get = async (query: string) => {
  const res = await GET(new NextRequest(`https://mcppedia.org/api/v1/servers?${query}`))
  return { status: res.status, body: await res.json() }
}
const inArg = (call: Call) => call.ops.find(o => o[0] === 'in') as [string, string, string[]]
const isNarrow = (call: Call) => call.columns.startsWith('slug, npm_package')

const FS = '@modelcontextprotocol/server-filesystem'
const PW = '@playwright/mcp'
const CANDIDATES = [
  // Most-starred first, as the route orders them.
  { slug: 'claims-it', npm_package: FS, github_url: 'https://github.com/someone/assay' },
  { slug: 'filesystem', npm_package: FS, github_url: 'https://github.com/modelcontextprotocol/servers' },
  { slug: 'same-owner-fork', npm_package: FS, github_url: 'https://github.com/modelcontextprotocol/servers-archived' },
  { slug: 'playwright-mcp', npm_package: PW, github_url: 'https://github.com/microsoft/playwright-mcp' },
  // A fork named like the package corroborates by name; fewer stars, so it loses.
  { slug: 'pw-namesake', npm_package: PW, github_url: 'https://github.com/someone/playwright-mcp' },
  { slug: 'bridge-user', npm_package: 'mcp-remote', github_url: 'https://github.com/x/godot-mcp' },
  // Its repo IS called `skills`, but neither name says MCP.
  { slug: 'generic', npm_package: 'skills', github_url: 'https://github.com/someone/skills' },
]

beforeEach(() => vi.clearAllMocks())

describe('GET /api/v1/servers exact-match lookups', () => {
  it('npm_package returns one corroborated row per package and never a mere claimant', async () => {
    mockDb(call => (isNarrow(call) ? CANDIDATES : (inArg(call)[2]).map(slug => ({ slug }))))
    const { status, body } = await get(`npm_package=${encodeURIComponent(FS)},${PW},mcp-remote,skills`)
    expect(status).toBe(200)
    expect(body.servers.map((s: { slug: string }) => s.slug)).toEqual(['filesystem', 'playwright-mcp'])
    expect(body.total).toBe(2)
    // Candidate read: exact names, archived rows excluded, narrow columns.
    expect(inArg(calls[0])).toEqual(['in', 'npm_package', [FS, PW, 'mcp-remote', 'skills']])
    expect(calls[0].ops).toContainEqual(['eq', 'is_archived', false])
    expect(calls[0].ops).toContainEqual(['order', 'github_stars', { ascending: false, nullsFirst: false }])
    // Full-field read is for the winners only, and never carries the tool payloads.
    expect(inArg(calls[1])).toEqual(['in', 'slug', ['filesystem', 'playwright-mcp']])
    expect(calls[1].columns).toContain('cve_count')
    expect(calls[1].columns).not.toMatch(/\btools\b/)
  })

  it('returns nothing, without a second read, when no row owns the package', async () => {
    mockDb(() => [CANDIDATES[0], CANDIDATES[5], CANDIDATES[6]])
    const { body } = await get(`npm_package=${encodeURIComponent(FS)}`)
    expect(body.servers).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('pip_package asks for the common spellings and needs the repo to be named for the package', async () => {
    mockDb(call => (isNarrow(call)
      ? [
          { slug: 'everything', pip_package: 'mcp-server-git', github_url: 'https://github.com/modelcontextprotocol/servers' },
          { slug: 'wireshark', pip_package: 'Wireshark_MCP', github_url: 'https://github.com/bx33661/wireshark-mcp' },
          { slug: 'unasked', pip_package: 'other-pkg', github_url: 'https://github.com/a/other-pkg' },
        ]
      : inArg(call)[2].map(slug => ({ slug }))))
    const { body } = await get('pip_package=Wireshark.MCP,mcp-server-git')
    expect(inArg(calls[0])).toEqual(['in', 'pip_package', ['wireshark.mcp', 'wireshark-mcp', 'wireshark_mcp', 'mcp-server-git', 'mcp_server_git']])
    expect(body.servers.map((s: { slug: string }) => s.slug)).toEqual(['wireshark'])
  })

  it('remote_host matches the host exactly, not as a prefix', async () => {
    mockDb(call => (isNarrow(call)
      ? [
          { slug: 'make', remote_url: 'https://mcp.make.com/v2', github_url: null },
          { slug: 'lookalike', remote_url: 'https://mcp.make.com.evil.dev/v2', github_url: null },
        ]
      : inArg(call)[2].map(slug => ({ slug }))))
    const { body } = await get('remote_host=MCP.make.com')
    expect(calls[0].ops.find(o => o[0] === 'or')).toEqual([
      'or', 'remote_url.ilike.https_//mcp.make.com%,remote_url.ilike.http_//mcp.make.com%',
    ])
    expect(body.servers.map((s: { slug: string }) => s.slug)).toEqual(['make'])
  })

  it('drops values that are not package- or host-shaped before they reach a filter', async () => {
    mockDb(() => [])
    const { status, body } = await get(`npm_package=${encodeURIComponent('a),or(slug.eq.x')},ok-pkg&remote_host=${encodeURIComponent('x.com%,slug.ilike.*')}`)
    expect(status).toBe(200)
    expect(body.servers).toEqual([])
    expect(calls).toHaveLength(1)
    expect(inArg(calls[0])).toEqual(['in', 'npm_package', ['ok-pkg']])
  })

  it('rejects more than 25 values', async () => {
    mockDb(() => [])
    const { status } = await get(`npm_package=${Array.from({ length: 26 }, (_, i) => `p${i}`).join(',')}`)
    expect(status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('leaves the plain list untouched when no lookup parameter is given', async () => {
    mockDb(() => [{ slug: 'a' }])
    const { body } = await get('q=git')
    expect(body.servers).toEqual([{ slug: 'a' }])
    expect(calls[0].ops.some(o => o[0] === 'range')).toBe(true)
  })
})
