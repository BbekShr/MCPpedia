import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseConfig,
  deriveIdentifier,
  npmNameFromSpec,
  pipNameFromSpec,
  canonicalRemote,
  lookupTerms,
  fetchCatalog,
  buildReport,
  formatReport,
  runAudit,
  claudeDesktopConfigPath,
  type CatalogRow,
  type ConfigEntry,
} from '@/cli/audit'

const id = (entry: unknown) => {
  const d = deriveIdentifier(entry)
  return 'identifier' in d ? d.identifier : d.reason
}

describe('deriveIdentifier', () => {
  it('reads the npm package from npx args, dropping flags and version', () => {
    expect(id({ command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2025.1.0', '/Users/me/secret-dir'] }))
      .toEqual({ kind: 'npm', value: '@modelcontextprotocol/server-filesystem' })
    expect(id({ command: 'npx', args: ['firecrawl-mcp'] })).toEqual({ kind: 'npm', value: 'firecrawl-mcp' })
    expect(id({ command: 'bunx', args: ['@playwright/mcp@latest', '--headless'] })).toEqual({ kind: 'npm', value: '@playwright/mcp' })
  })

  it('honours --package / -p, and dlx-style runners', () => {
    expect(id({ command: 'npx', args: ['--package=@upstash/context7-mcp', 'context7-mcp'] })).toEqual({ kind: 'npm', value: '@upstash/context7-mcp' })
    expect(id({ command: 'npx', args: ['-y', '-p', 'some-mcp', 'run-it'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
    expect(id({ command: 'pnpm', args: ['dlx', 'some-mcp'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
    expect(id({ command: 'bun', args: ['x', 'some-mcp'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
  })

  it('unwraps Windows cmd /c and full paths to the runner', () => {
    expect(id({ command: 'cmd', args: ['/c', 'npx', '-y', 'some-mcp'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
    expect(id({ command: 'C:\\Program Files\\nodejs\\npx.cmd', args: ['some-mcp'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
    expect(id({ command: '/opt/homebrew/bin/npx', args: ['some-mcp'] })).toEqual({ kind: 'npm', value: 'some-mcp' })
  })

  it('accepts a whole command line in `command`', () => {
    expect(id({ command: 'npx -y some-mcp --flag' })).toEqual({ kind: 'npm', value: 'some-mcp' })
  })

  it('reads the PyPI package from uvx, uv tool run and pipx run', () => {
    expect(id({ command: 'uvx', args: ['mcp-server-git', '--repository', '/code'] })).toEqual({ kind: 'pip', value: 'mcp-server-git' })
    expect(id({ command: 'uvx', args: ['--python', '3.12', '--from', 'Wireshark_MCP[all]==1.2', 'wireshark'] })).toEqual({ kind: 'pip', value: 'wireshark_mcp' })
    expect(id({ command: 'uv', args: ['tool', 'run', 'some-mcp@latest'] })).toEqual({ kind: 'pip', value: 'some-mcp' })
    expect(id({ command: 'pipx', args: ['run', 'some-mcp'] })).toEqual({ kind: 'pip', value: 'some-mcp' })
  })

  it('keeps only the host of a remote url to send, and compares the path locally', () => {
    expect(id({ type: 'http', url: 'https://MCP.Example.com/v2/mcp?api_key=SECRET#x' }))
      .toEqual({ kind: 'url', host: 'mcp.example.com', value: 'mcp.example.com/v2' })
    expect(id({ serverUrl: 'https://ai.example.net/sse' })).toEqual({ kind: 'url', host: 'ai.example.net', value: 'ai.example.net' })
  })

  it('treats mcp-remote as the remote server it bridges to', () => {
    expect(id({ command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.example.com/sse', '--header', 'Authorization: Bearer SECRET'] }))
      .toEqual({ kind: 'url', host: 'mcp.example.com', value: 'mcp.example.com' })
    expect(id({ command: 'npx', args: ['mcp-remote'] })).toBe('mcp-remote with no remote URL')
  })

  it('gives a reason instead of an identifier for what it cannot look up', () => {
    expect(id({ command: 'node', args: ['/Users/me/server.js'] })).toBe('local command (node)')
    expect(id({ command: 'docker', args: ['run', '-i', 'mcp/github'] })).toBe('local command (docker)')
    expect(id({ command: 'npx', args: ['./local-server'] })).toBe('npx runs a path or git source')
    expect(id({ command: 'npx', args: ['github:someone/repo'] })).toBe('npx runs a path or git source')
    expect(id({ command: 'uvx', args: ['--from', 'git+https://github.com/a/b', 'b'] })).toBe('uvx runs a path or git source')
    expect(id({ command: 'npx', args: ['-y'] })).toBe('no package in npx args')
    expect(id({ url: 'http://localhost:3000/mcp' })).toBe('local or private endpoint')
    expect(id({ url: 'http://192.168.1.20/mcp' })).toBe('local or private endpoint')
    expect(id({ url: 'ws://example.com/mcp' })).toBe('URL is not http(s)')
    expect(id({})).toBe('no command or url')
    expect(id('npx foo')).toBe('entry is not an object')
  })
})

describe('spec parsing', () => {
  it('npmNameFromSpec', () => {
    expect(npmNameFromSpec('@Scope/Name@1.0.0')).toBe('@scope/name')
    expect(npmNameFromSpec('name@^2')).toBe('name')
    expect(npmNameFromSpec('../x')).toBeNull()
    expect(npmNameFromSpec('https://example.com/x.tgz')).toBeNull()
    expect(npmNameFromSpec('bad name')).toBeNull()
  })
  it('pipNameFromSpec', () => {
    expect(pipNameFromSpec('pkg>=1,<2')).toBe('pkg')
    expect(pipNameFromSpec('changedetection.io')).toBe('changedetection.io')
    expect(pipNameFromSpec('./dir')).toBeNull()
  })
  it('canonicalRemote ignores trailing slash, transport suffix, query and case of host', () => {
    expect(canonicalRemote('https://A.example.com/x/mcp/')).toBe('a.example.com/x')
    expect(canonicalRemote('https://a.example.com/x?k=1')).toBe('a.example.com/x')
    expect(canonicalRemote('https://a.example.com:8443/SSE')).toBe('a.example.com:8443')
    expect(canonicalRemote('not a url')).toBeNull()
    expect(canonicalRemote(null)).toBeNull()
  })
})

describe('parseConfig', () => {
  it('reads mcpServers, and VS Code style servers', () => {
    const entries = parseConfig(JSON.stringify({
      mcpServers: {
        fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'] },
        mine: { command: 'node', args: ['server.js'] },
      },
    }), 'a.json')
    expect(entries).toEqual([
      { name: 'fs', config: 'a.json', identifier: { kind: 'npm', value: '@modelcontextprotocol/server-filesystem' } },
      { name: 'mine', config: 'a.json', identifier: null, reason: 'local command (node)' },
    ])
    expect(parseConfig('{"servers":{"x":{"command":"uvx","args":["some-mcp"]}}}', 'b.json')[0].identifier)
      .toEqual({ kind: 'pip', value: 'some-mcp' })
  })
  it('returns nothing for a config with no servers and throws on invalid JSON', () => {
    expect(parseConfig('{}', 'a.json')).toEqual([])
    expect(parseConfig('[]', 'a.json')).toEqual([])
    expect(parseConfig('{"mcpServers":null}', 'a.json')).toEqual([])
    expect(() => parseConfig('{nope', 'a.json')).toThrow()
  })
})

const row = (over: Partial<CatalogRow>): CatalogRow => ({
  slug: 'x', name: 'X', npm_package: null, pip_package: null, remote_url: null,
  score_total: 80, cve_count: 0, health_status: 'active', ...over,
})
const entry = (name: string, identifier: ConfigEntry['identifier'], reason?: string): ConfigEntry =>
  ({ name, config: 'c.json', identifier, ...(reason ? { reason } : {}) })

describe('buildReport', () => {
  const entries = [
    entry('fs', { kind: 'npm', value: '@modelcontextprotocol/server-filesystem' }),
    entry('git', { kind: 'pip', value: 'wireshark_mcp' }),
    entry('make', { kind: 'url', host: 'mcp.make.com', value: 'mcp.make.com/v2' }),
    entry('other', { kind: 'url', host: 'mcp.make.com', value: 'mcp.make.com/other' }),
    entry('ghost', { kind: 'npm', value: 'ghost-mcp' }),
    entry('mine', null, 'local command (node)'),
  ]
  const catalog = {
    npm: [row({ slug: 'filesystem', name: 'Filesystem', npm_package: '@modelcontextprotocol/server-filesystem', score_total: 86, cve_count: 2 })],
    pip: [row({ slug: 'wireshark', name: 'Wireshark', pip_package: 'Wireshark-MCP', health_status: null, score_total: null })],
    url: [
      row({ slug: 'make-low', remote_url: 'https://mcp.make.com/v2/', score_total: 10 }),
      row({ slug: 'make', name: 'Make', remote_url: 'https://mcp.make.com/v2', score_total: 90 }),
    ],
  }
  const report = buildReport(['c.json'], entries, catalog)

  it('matches each kind on its own key', () => {
    expect(report.servers.map(s => [s.name, s.slug, s.advisories, s.health, s.url])).toEqual([
      ['fs', 'filesystem', 2, 'active', 'https://mcppedia.org/s/filesystem'],
      ['git', 'wireshark', 0, 'unknown', 'https://mcppedia.org/s/wireshark'],
      ['make', 'make', 0, 'active', 'https://mcppedia.org/s/make'],
    ])
    expect(report.summary).toEqual({ matched: 3, unmatched: 3, with_advisories: 1 })
    expect(report.watch).toBe('https://mcppedia.org/watch')
  })

  it('lists what it could not match, with the reason', () => {
    expect(report.unmatched).toEqual([
      { name: 'other', config: 'c.json', reason: 'no MCPpedia entry for this endpoint on mcp.make.com' },
      { name: 'ghost', config: 'c.json', reason: 'npm package ghost-mcp has no verified MCPpedia entry' },
      { name: 'mine', config: 'c.json', reason: 'local command (node)' },
    ])
  })

  it('never matches an npm entry against a row from another lookup', () => {
    // A row that came back for a host lookup happens to claim the package.
    const stray = { npm: [], pip: [], url: [row({ slug: 'claimer', npm_package: 'ghost-mcp', remote_url: 'https://mcp.make.com/v2' })] }
    const r = buildReport(['c.json'], [entry('ghost', { kind: 'npm', value: 'ghost-mcp' })], stray)
    expect(r.servers).toEqual([])
  })

  it('formats a report that ends with the watch link', () => {
    const text = formatReport(report)
    expect(text).toContain('! fs')
    expect(text).toContain('2 open advisories')
    expect(text).toContain('https://mcppedia.org/s/filesystem')
    expect(text).toContain('Not checked (3)')
    expect(text).toContain('1 of 3 matched servers has open advisories.')
    expect(text.split('\n').at(-1)).toBe('Get alerted when this changes: https://mcppedia.org/watch')
  })
})

describe('fetchCatalog', () => {
  it('sends one request per kind, in batches of 25, with only names and hosts', async () => {
    const entries = [
      ...Array.from({ length: 26 }, (_, i) => entry(`n${i}`, { kind: 'npm' as const, value: `pkg-${i}` })),
      entry('dup', { kind: 'npm', value: 'pkg-0' }),
      entry('p', { kind: 'pip', value: 'py-pkg' }),
      entry('u', { kind: 'url', host: 'mcp.example.com', value: 'mcp.example.com/s/SECRETPATH' }),
    ]
    expect(lookupTerms(entries, 'npm')).toHaveLength(26)
    const urls: string[] = []
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url)
      return { ok: true, status: 200, json: async () => ({ servers: [row({ slug: `r${urls.length}` })] }) }
    })
    const catalog = await fetchCatalog(entries, fetchImpl, 'http://api.test')
    expect(urls).toHaveLength(4)
    expect(urls[0]).toMatch(/^http:\/\/api\.test\/api\/v1\/servers\?npm_package=pkg-0,.*pkg-24&limit=100$/)
    expect(urls[1]).toBe('http://api.test/api/v1/servers?npm_package=pkg-25&limit=100')
    expect(urls[2]).toBe('http://api.test/api/v1/servers?pip_package=py-pkg&limit=100')
    expect(urls[3]).toBe('http://api.test/api/v1/servers?remote_host=mcp.example.com&limit=100')
    expect(catalog.npm.map(r => r.slug)).toEqual(['r1', 'r2'])
    expect(catalog.url.map(r => r.slug)).toEqual(['r4'])
  })

  it('throws on an API error', async () => {
    const fetchImpl = async () => ({ ok: false, status: 429, json: async () => ({}) })
    await expect(fetchCatalog([entry('a', { kind: 'npm', value: 'a' })], fetchImpl)).rejects.toThrow('MCPpedia API returned 429')
  })
})

describe('runAudit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcppedia-audit-'))
  const config = join(dir, '.mcp.json')
  writeFileSync(config, JSON.stringify({
    mcpServers: {
      fs: {
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', '/Users/me/PRIVATE_DIR'],
        env: { API_TOKEN: 'ENV_SECRET' },
      },
      hosted: { url: 'https://mcp.example.com/u/PATH_SECRET/mcp?key=QUERY_SECRET', headers: { Authorization: 'Bearer HEADER_SECRET' } },
      mine: { command: 'node', args: ['ARG_SECRET.js'] },
    },
  }))

  const run = async (args: string[], servers: Partial<CatalogRow>[], cwd = dir) => {
    const urls: string[] = []
    const out: string[] = []
    const err: string[] = []
    const code = await runAudit({
      args, cwd, home: join(dir, 'no-home'), platform: 'linux', env: {},
      fetch: async url => {
        urls.push(url)
        return { ok: true, status: 200, json: async () => ({ servers: url.includes('npm_package') ? servers.map(row) : [] }) }
      },
      log: l => out.push(l), error: l => err.push(l),
    })
    return { code, urls, out: out.join('\n'), err: err.join('\n') }
  }
  const fsRow = { slug: 'filesystem', name: 'Filesystem', npm_package: '@modelcontextprotocol/server-filesystem' }

  it('exits 1 when a matched server has an open advisory', async () => {
    const r = await run([], [{ ...fsRow, cve_count: 2 }])
    expect(r.code).toBe(1)
    expect(r.out).toContain('https://mcppedia.org/s/filesystem')
    expect(r.out.trimEnd().endsWith('https://mcppedia.org/watch')).toBe(true)
  })

  it('exits 0 when nothing matched has one, and --json prints the report', async () => {
    const r = await run([dir, '--json'], [{ ...fsRow, cve_count: 0 }])
    expect(r.code).toBe(0)
    const report = JSON.parse(r.out)
    expect(report.summary).toEqual({ matched: 1, unmatched: 2, with_advisories: 0 })
    expect(report.servers[0]).toMatchObject({ name: 'fs', slug: 'filesystem', advisories: 0, kind: 'npm' })
    expect(report.watch).toBe('https://mcppedia.org/watch')
  })

  it('sends nothing from the config except package names and hosts, and prints no secrets', async () => {
    const r = await run(['--json'], [{ ...fsRow, cve_count: 0 }])
    expect(r.urls).toEqual([
      'https://mcppedia.org/api/v1/servers?npm_package=%40modelcontextprotocol%2Fserver-filesystem&limit=100',
      'https://mcppedia.org/api/v1/servers?remote_host=mcp.example.com&limit=100',
    ])
    for (const secret of ['PRIVATE_DIR', 'ENV_SECRET', 'PATH_SECRET', 'QUERY_SECRET', 'HEADER_SECRET', 'ARG_SECRET']) {
      expect(r.urls.join(' ')).not.toContain(secret)
      expect(r.out).not.toContain(secret)
    }
  })

  it('exits 2 when it cannot run', async () => {
    expect((await run([join(dir, 'missing.json')], [])).code).toBe(2)
    expect((await run([], [], join(dir, 'empty'))).err).toContain('No MCP config found')
    expect((await run(['--nope'], [])).code).toBe(2)
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, '{nope')
    expect((await run([bad], [])).err).toContain('Could not parse')
  })
})

describe('claudeDesktopConfigPath', () => {
  it('follows the platform', () => {
    expect(claudeDesktopConfigPath('/h', 'darwin', {})).toBe('/h/Library/Application Support/Claude/claude_desktop_config.json')
    expect(claudeDesktopConfigPath('/h', 'linux', {})).toBe('/h/.config/Claude/claude_desktop_config.json')
  })
})
