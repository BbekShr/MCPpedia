import { describe, it, expect } from 'vitest'
import {
  renderArticle,
  renderWeeklyIssue,
  renderSpotlight,
  renderTrending,
  renderSecurityAlert,
  renderCategoryDeepDive,
  mdxText,
  type ServerRow,
  type WeeklyPick,
} from '@/bots/lib/blog-templates'
import { splitTrailingMeta } from '@/bots/lib/weekly-issue'

const server = (over: Partial<ServerRow> = {}): ServerRow => ({
  slug: 'example-server',
  name: 'Example Server',
  tagline: 'Does a useful thing.',
  github_stars: 120,
  score_total: 82,
  score_security: 24,
  score_maintenance: 20,
  score_efficiency: 16,
  score_documentation: 12,
  score_compatibility: 10,
  tool_count: 7,
  ...over,
})

describe('mdxText', () => {
  // MDX parses `{` as an expression and `<` as a JSX tag. A server name or
  // tagline carrying either would break the page build for a bot-written file
  // that no human reviews before it ships.
  it('escapes MDX-significant characters', () => {
    expect(mdxText('a{b}c')).toBe('a&#123;b&#125;c')
    expect(mdxText('<script>')).toBe('&lt;script&gt;')
  })

  it('collapses whitespace and handles nullish input', () => {
    expect(mdxText('a\n\n  b')).toBe('a b')
    expect(mdxText(null)).toBe('')
    expect(mdxText(undefined)).toBe('')
  })
})

describe('renderWeeklyIssue', () => {
  const pick: WeeklyPick = {
    slug: 'example-server',
    name: 'Example Server',
    tagline: 'Does a useful thing.',
    github_stars: 4200,
    starGain: 310,
    score_total: 91,
    tool_count: 3,
    license: 'MIT',
    requires_api_key: false,
    transport: ['stdio'],
    tools: [
      { name: 'search', description: 'Search the index.' },
      { name: 'Troubleshooting', description: 'make doctor checks the host.' },
    ],
    install_configs: { 'claude-desktop': { mcpServers: { example: { command: 'uvx', args: ['example'] } } } },
  }
  const patchItems = [
    {
      slug: 'popular-server',
      name: 'Popular Server',
      github_stars: 49000,
      critical: 0,
      high: 2,
      withFix: 2,
      advisories: [{ id: 'CVE-2026-1', severity: 'high', title: 'Heap overflow on import', fixed_version: '1.2.3' }],
    },
  ]
  const patchTotals = { advisories: 203, servers: 103, critical: 18, high: 185 }
  const finding = {
    key: 'new-signal',
    value: '60',
    label: 'of 5,169 new servers have 50+ stars',
    statement: '5,169 servers were added to the catalog in the last 7 days.',
  }

  it('returns null without a pick', () => {
    expect(renderWeeklyIssue({ pick: { slug: '' } })).toBeNull()
  })

  it('carries all three parts from the data it was given', () => {
    const out = renderWeeklyIssue({ pick, patchItems, patchTotals, finding })!
    expect(out.body).toContain('[Example Server](/s/example-server)')
    expect(out.body).toContain('[Popular Server](/s/popular-server)')
    expect(out.body).toContain('203 critical or high-severity advisories across 103 active servers')
    expect(out.body).toContain('5,169 servers were added')
    expect(out.title.length).toBeLessThanOrEqual(79)
  })

  // The old roundup shipped the same title five weeks running. The title has
  // to turn on the pick, not on catalog counts.
  it('names the pick in the title', () => {
    const out = renderWeeklyIssue({ pick, patchItems, patchTotals, finding })!
    expect(out.title).toContain('Example Server')
  })

  // Stored tools are scraped from READMEs and include prose fragments filed as
  // tool names. A template cannot tell which are real, so it prints none — and
  // counts tools from tool_count, not from the trimmed list's length.
  it('prints the stored install config but not the scraped tool list', () => {
    const out = renderWeeklyIssue({ pick })!
    expect(out.body).toContain('"command": "uvx"')
    expect(out.body).not.toContain('Troubleshooting')
    expect(out.body).toContain('tools={3}')
    expect(out.body).toContain('3 tools')
  })

  it('says so plainly when nothing needs patching', () => {
    const out = renderWeeklyIssue({ pick, patchItems: [] })!
    expect(out.body).toContain('No critical or high-severity advisories were recorded')
  })

  it('escapes hostile server names into the body and props', () => {
    const out = renderWeeklyIssue({ pick: { ...pick, name: 'Evil <script> {x}' } })!
    expect(out.body).not.toMatch(/<script>/)
    expect(out.body).not.toMatch(/\{x\}/)
  })
})

describe('renderSpotlight', () => {
  it('breaks the score into the five scoring dimensions', () => {
    const out = renderSpotlight(server())!
    for (const dim of ['Security', 'Maintenance', 'Efficiency', 'Documentation', 'Compatibility']) {
      expect(out.body).toContain(`label="${dim}"`)
    }
    expect(out.body).toContain('82/100')
  })

  it('warns when the server carries open advisories', () => {
    const out = renderSpotlight(server({ cve_count: 3 }))!
    expect(out.body).toContain('Callout type="warning"')
    expect(out.body).toContain('3 open advisories')
  })

  it('omits the advisory warning when there are none', () => {
    expect(renderSpotlight(server({ cve_count: 0 }))!.body).not.toContain('open advisories')
  })
})

describe('renderTrending', () => {
  it('ranks by the star gain it was handed', () => {
    const out = renderTrending([
      server({ slug: 'a', name: 'A', starGain: 80 }),
      server({ slug: 'b', name: 'B', starGain: 20 }),
    ])!
    expect(out.body.indexOf('/s/a')).toBeLessThan(out.body.indexOf('/s/b'))
    expect(out.body).toContain('+80')
  })

  it('returns null with no trending servers', () => {
    expect(renderTrending([])).toBeNull()
  })
})

describe('renderSecurityAlert', () => {
  it('returns null with no advisories', () => {
    expect(renderSecurityAlert([])).toBeNull()
  })

  // OSV descriptions are themselves markdown. Collapsed to one line without
  // stripping the block syntax, a leading `###` renders as a heading mid-post
  // and wrecks the document outline.
  it('flattens markdown headings out of advisory prose', () => {
    const out = renderSecurityAlert([
      {
        id: 'adv-1',
        cve_id: 'CVE-2026-0001',
        severity: 'critical',
        title: 'Path traversal',
        description: '### Summary\nAn attacker can read any file.\n### Impact\nTotal.',
        servers: { slug: 'example-server', name: 'Example Server' },
      },
    ])!
    expect(out.body).not.toMatch(/^#{1,6} (Summary|Impact)/m)
    expect(out.body).toContain('An attacker can read any file.')
  })

  it('counts distinct affected servers, not advisories', () => {
    const out = renderSecurityAlert([
      { id: '1', cve_id: 'CVE-1', severity: 'high', servers: { slug: 'x', name: 'X' } },
      { id: '2', cve_id: 'CVE-2', severity: 'high', servers: { slug: 'x', name: 'X' } },
    ])!
    expect(out.body).toContain('1 catalogued MCP server')
  })
})

describe('renderCategoryDeepDive', () => {
  it('refuses to rank fewer than three servers', () => {
    expect(renderCategoryDeepDive('data', [server(), server({ slug: 'b' })])).toBeNull()
  })

  it('titles the category in human form', () => {
    const rows = [server({ slug: 'a' }), server({ slug: 'b' }), server({ slug: 'c' })]
    expect(renderCategoryDeepDive('developer-tools', rows)!.title).toContain('Developer Tools')
  })
})

describe('renderArticle', () => {
  // buildArticleFromResponse parses the trailing ```json block for frontmatter,
  // so the templates must emit the same shape the model was prompted for.
  it('appends a parseable json metadata block', () => {
    const out = renderArticle('server-spotlight', { server: server() })!
    const match = out.match(/```json\s*\n?(\{[\s\S]*?\})\s*\n?```/)
    expect(match).not.toBeNull()
    const meta = JSON.parse(match![1])
    expect(meta.title).toBeTruthy()
    expect(meta.description.length).toBeLessThanOrEqual(160)
    expect(meta.hook).toBeTruthy()
  })

  // The weekly issue has a ```json install config in its body. The metadata is
  // the LAST block, and the install config must survive in the article.
  it('keeps the weekly install config in the body and the metadata last', () => {
    const out = renderArticle('weekly-roundup', {
      pick: {
        slug: 'example-server',
        name: 'Example Server',
        install_configs: { 'claude-desktop': { mcpServers: { example: { command: 'uvx' } } } },
      },
    })!
    const { body, meta } = splitTrailingMeta(out)
    expect(meta?.title).toContain('Example Server')
    expect(body).toContain('"command": "uvx"')
  })

  it('returns null for a type it cannot render', () => {
    expect(renderArticle('seo-guide', {})).toBeNull()
  })

  it('returns null rather than an empty post when the data is too thin', () => {
    expect(renderArticle('category-deep-dive', { category: 'data', servers: [] })).toBeNull()
  })
})
