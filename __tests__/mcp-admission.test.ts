import { describe, it, expect } from 'vitest'
import { isLikelyMcpPackage, judgeStoredRow, type StoredRowEvidence } from '@/bots/lib/mcp-admission'

// Names and descriptions below are the ones npm's search API returned on
// 2026-12-03, and the rejected ones are rows that were live on mcppedia.org
// that day with scores of 50–90.
describe('isLikelyMcpPackage', () => {
  it.each([
    ['@babel/plugin-syntax-nullish-coalescing-operator', 'Allow parsing of the nullish-coalescing operator'],
    ['@babel/plugin-syntax-optional-catch-binding', 'Allow parsing of optional catch bindings'],
    ['@babel/plugin-syntax-object-rest-spread', 'Allow parsing of object rest/spread'],
    ['babel-plugin-macros', 'Allows you to build compile-time libraries'],
    ['babel-plugin-module-resolver', 'Module resolver plugin for Babel'],
    ['@babel/plugin-transform-typescript', null],
  ])('rejects %s', (name, description) => {
    expect(isLikelyMcpPackage(name, description)).toBe(false)
  })

  it.each([
    ['@playwright/mcp', 'Playwright Tools for MCP'],
    ['firecrawl-mcp', 'Firecrawl MCP server: search, scrape, parse, crawl, map, and interact with the web'],
    ['firecrawl-mcp-server', null],
    ['@modelcontextprotocol/server-filesystem', 'MCP server for filesystem access'],
    ['@upstash/context7-mcp', null],
    // No "mcp" in the name: the description carries the signal.
    ['supergateway', 'Run MCP stdio servers over SSE'],
    ['today-history', 'A FastMCP microservice for on-this-day events'],
    ['some-server', 'Server for the Model Context Protocol'],
  ])('admits %s', (name, description) => {
    expect(isLikelyMcpPackage(name, description)).toBe(true)
  })

  it('rejects the other things MCP abbreviates', () => {
    expect(isLikelyMcpPackage('mcp-status', 'Query a Minecraft server')).toBe(false)
    expect(isLikelyMcpPackage('tron-mcp', 'Master Control Program emulator')).toBe(false)
    expect(isLikelyMcpPackage('MCPTool', 'A tool for Minecraft pentesting')).toBe(false)
  })

  // Both were live rows the old rule would refuse to re-admit.
  it('admits an MCP server that is about Minecraft, or mislabelled', () => {
    expect(isLikelyMcpPackage('minecraft-server-mcp', 'Model Context Protocol server for Minecraft server management')).toBe(true)
    expect(isLikelyMcpPackage('iflow-mcp_hexix23-shodan-mcp-server', 'Master Control Program for Shodan API')).toBe(true)
  })
})

describe('judgeStoredRow', () => {
  const babel: StoredRowEvidence = {
    slug: 'plugin-syntax-nullish-coalescing-operator',
    name: 'Plugin Syntax Nullish Coalescing Operator',
    tagline: 'Allow parsing of the nullish-coalescing operator',
    description: 'The compiler for writing next generation JavaScript.',
    npm_package: '@babel/plugin-syntax-nullish-coalescing-operator',
    pip_package: null,
    github_url: 'https://github.com/babel/babel/tree/master/packages/babel-plugin-syntax-nullish-coalescing-operator',
    tags: ['babel', 'plugin', 'syntax'],
    registry_id: null,
  }

  it('fails the Babel row that scored 90', () => {
    expect(judgeStoredRow(babel)).toEqual({ admit: false, reason: 'no-mcp-signal' })
  })

  it('admits a row whose only signal is its repo url, as the GitHub path does', () => {
    expect(judgeStoredRow({
      slug: 'playwright', name: 'Playwright', tagline: 'Browser automation',
      npm_package: null, pip_package: null,
      github_url: 'https://github.com/microsoft/playwright-mcp',
    })).toEqual({ admit: true, reason: 'mcp-signal' })
  })

  it('admits on a topic tag or on the long description', () => {
    const quiet = { slug: 'x', name: 'X', tagline: null, npm_package: null, pip_package: null, github_url: 'https://github.com/a/x' }
    expect(judgeStoredRow(quiet).admit).toBe(false)
    expect(judgeStoredRow({ ...quiet, tags: ['mcp-server'] }).admit).toBe(true)
    expect(judgeStoredRow({ ...quiet, description: 'A Model Context Protocol server for X.' }).admit).toBe(true)
  })

  it('never fails a row the registry vouches for', () => {
    expect(judgeStoredRow({ ...babel, registry_id: 'io.github.tldraw/tldraw' })).toEqual({ admit: true, reason: 'registry' })
  })

  it('fails a Minecraft row on its short fields only', () => {
    const row = { slug: 'mcp-status', name: 'Mcp Status', tagline: 'Minecraft server pinger', npm_package: 'mcp-status', pip_package: null, github_url: null }
    expect(judgeStoredRow(row)).toEqual({ admit: false, reason: 'false-positive-keyword' })
    expect(judgeStoredRow({ ...row, tagline: 'Status pinger', description: 'Also bridges to Minecraft.' }).admit).toBe(true)
  })
})
