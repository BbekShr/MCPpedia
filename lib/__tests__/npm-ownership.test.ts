import { describe, expect, it } from 'vitest'
import {
  looksLikeMcpPackage,
  npmPackageBelongsToRepo,
  pipPackageBelongsToRepo,
  rankByOwnDownloads,
} from '../npm-ownership'

describe('npmPackageBelongsToRepo', () => {
  it('accepts a package published from its own repo', () => {
    const own: [string, string][] = [
      ['@upstash/context7-mcp', 'https://github.com/upstash/context7'],
      ['@modelcontextprotocol/server-filesystem', 'https://github.com/modelcontextprotocol/servers'],
      ['@wonderwhy-er/desktop-commander', 'https://github.com/wonderwhy-er/DesktopCommanderMCP'],
      ['@notionhq/notion-mcp-server', 'https://github.com/makenotion/notion-mcp-server'],
      ['@playwright/mcp', 'https://github.com/microsoft/playwright-mcp'],
      ['chrome-devtools-mcp', 'https://github.com/ChromeDevTools/chrome-devtools-mcp'],
      ['firecrawl-mcp', 'git+https://github.com/firecrawl/firecrawl-mcp-server.git'],
      ['mongodb-mcp-server', 'https://github.com/mongodb-js/mongodb-mcp-server'],
    ]
    for (const [pkg, url] of own) expect(npmPackageBelongsToRepo(pkg, url), pkg).toBe(true)
  })

  it('rejects a package scraped from someone else', () => {
    // The rows that filled the production leaderboard on 2026-12-03.
    const foreign: [string, string][] = [
      ['vercel', 'https://github.com/armulee/ai-gateway-mcp'],
      ['skills', 'https://github.com/polynode-co/antwork'],
      ['https', 'https://github.com/scdolab/scdo-agent-plugins'],
      ['@modelcontextprotocol/server-filesystem', 'https://github.com/patruff/ollama-mcp-bridge'],
      ['@upstash/context7-mcp', 'https://github.com/jellydn/my-ai-tools'],
      ['@sentry/mcp-server', 'https://github.com/BrandonDR/sentry-mcp-http-server'],
    ]
    for (const [pkg, url] of foreign) expect(npmPackageBelongsToRepo(pkg, url), pkg).toBe(false)
  })

  it('does not match a generic single word against a repo that merely contains it', () => {
    expect(npmPackageBelongsToRepo('is', 'https://github.com/acme/is-mcp')).toBe(false)
    expect(npmPackageBelongsToRepo('skills', 'https://github.com/acme/skills-mcp')).toBe(false)
    expect(npmPackageBelongsToRepo('skills', 'https://github.com/acme/agent-skills')).toBe(false)
    expect(npmPackageBelongsToRepo('vercel', 'https://github.com/acme/vercel-ai-mcp')).toBe(false)
  })

  it('is false without a package or a GitHub repo', () => {
    expect(npmPackageBelongsToRepo(null, 'https://github.com/a/b')).toBe(false)
    expect(npmPackageBelongsToRepo('pkg', null)).toBe(false)
    expect(npmPackageBelongsToRepo('tolk-skills', 'https://gitlab.com/tolktogo/agent-skills')).toBe(false)
    expect(npmPackageBelongsToRepo('@broken', 'https://github.com/broken/broken')).toBe(false)
  })
})

describe('looksLikeMcpPackage', () => {
  it('keeps MCP packages and drops general libraries', () => {
    expect(looksLikeMcpPackage('@upstash/context7-mcp', 'https://github.com/upstash/context7')).toBe(true)
    expect(looksLikeMcpPackage('@modelcontextprotocol/server-filesystem', null)).toBe(true)
    expect(
      looksLikeMcpPackage('@wonderwhy-er/desktop-commander', 'https://github.com/wonderwhy-er/DesktopCommanderMCP'),
    ).toBe(true)
    expect(looksLikeMcpPackage('color-space', 'https://github.com/colorjs/color-space')).toBe(false)
    expect(looksLikeMcpPackage('n8n', 'https://github.com/n8n-io/n8n')).toBe(false)
  })
})

describe('rankByOwnDownloads', () => {
  const row = (slug: string, npm_package: string, github_url: string, npm_weekly_downloads: number) => ({
    slug,
    npm_package,
    github_url,
    npm_weekly_downloads,
  })

  it('drops mis-scraped rows and lists each package once', () => {
    const rows = [
      row('ai-gateway', 'vercel', 'https://github.com/armulee/ai-gateway-mcp', 4_953_706),
      row('my-ai-tools', '@upstash/context7-mcp', 'https://github.com/jellydn/my-ai-tools', 1_325_440),
      row('context7', '@upstash/context7-mcp', 'https://github.com/upstash/context7', 1_262_754),
      row('context7-dup', '@upstash/context7-mcp', 'https://github.com/upstash/context7', 1_262_754),
      row('color-space', 'color-space', 'https://github.com/colorjs/color-space', 1_179_266),
      row('mongodb', 'mongodb-mcp-server', 'https://github.com/mongodb-js/mongodb-mcp-server', 167_494),
    ]
    expect(rankByOwnDownloads(rows, 10).map(r => r.slug)).toEqual(['context7', 'mongodb'])
  })

  it('stops at count', () => {
    const rows = [
      row('a', 'a-mcp-server', 'https://github.com/x/a-mcp-server', 3),
      row('b', 'b-mcp-server', 'https://github.com/x/b-mcp-server', 2),
      row('c', 'c-mcp-server', 'https://github.com/x/c-mcp-server', 1),
    ]
    expect(rankByOwnDownloads(rows, 2).map(r => r.slug)).toEqual(['a', 'b'])
  })
})

describe('pipPackageBelongsToRepo', () => {
  it('accepts a package named for its repo, across PEP 503 spellings', () => {
    expect(pipPackageBelongsToRepo('wireshark-mcp', 'https://github.com/bx33661/wireshark-mcp')).toBe(true)
    expect(pipPackageBelongsToRepo('Wireshark_MCP', 'git+https://github.com/bx33661/wireshark-mcp.git')).toBe(true)
    expect(pipPackageBelongsToRepo('changedetection.io', 'https://github.com/dgtlmoon/changedetection.io')).toBe(true)
    expect(pipPackageBelongsToRepo('gpt-researcher', 'https://github.com/assafelovic/gpt-researcher')).toBe(true)
    expect(pipPackageBelongsToRepo('tzero-mcp', 'https://github.com/someone/tzero-mcp-server')).toBe(true)
  })

  it('rejects a package the repo merely mentions', () => {
    expect(pipPackageBelongsToRepo('mcp-server-git', 'https://github.com/yawlabs/mcp-compliance')).toBe(false)
    expect(pipPackageBelongsToRepo('litellm', 'https://github.com/ogham-mcp/ogham-mcp')).toBe(false)
    // Unverifiable by name: a monorepo publishing under another name.
    expect(pipPackageBelongsToRepo('mcp-server-git', 'https://github.com/modelcontextprotocol/servers')).toBe(false)
    expect(pipPackageBelongsToRepo('mcp-server-git', null)).toBe(false)
    expect(pipPackageBelongsToRepo(null, 'https://github.com/a/b')).toBe(false)
  })
})
