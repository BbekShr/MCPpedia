import { describe, it, expect } from 'vitest'
import { extractNpmPackage, extractToolsWithRegex, isPlausibleToolName } from '@/bots/lib/readme-extract'

describe('extractNpmPackage', () => {
  it('reads a plain and a scoped npx package', () => {
    expect(extractNpmPackage('Run `npx -y my-mcp-server`')).toBe('my-mcp-server')
    expect(extractNpmPackage('npx @acme/mcp-widget')).toBe('@acme/mcp-widget')
  })

  it('does not take the scheme of a github: install spec as the package (#186)', () => {
    // caption-checker's README runs straight from GitHub; the bare `github`
    // used to be stored and pulled in the unrelated `github` package's
    // 57.8k weekly downloads and OSV results.
    expect(extractNpmPackage('npx -y github:markksantos/caption-checker --mcp')).toBeNull()
    expect(extractNpmPackage('npm install github:acme/widget')).toBeNull()
  })

  it('keeps looking past a github: spec for a real package later in the README', () => {
    const readme = 'npx -y github:acme/widget\n\nOr from npm:\n\nnpx -y acme-widget-mcp'
    expect(extractNpmPackage(readme)).toBe('acme-widget-mcp')
  })

  it('still skips denylisted toolchain packages', () => {
    expect(extractNpmPackage('npm install -g pnpm')).toBeNull()
  })
})

describe('extractToolsWithRegex', () => {
  it('does not turn README section headings into tools (#176, #186)', () => {
    const readme = [
      '## Study',
      '',
      '[`study/`](study) holds the code and data behind the study.',
      '',
      '## License',
      '',
      'MIT © [Mark Studios](https://www.markstudios.com), a studio.',
      '',
      '### Connect',
      '',
      'Point your client at the endpoint below.',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })

  it('does not take a bold Title Case label as a tool', () => {
    expect(extractToolsWithRegex('**Gates** - every write needs approval').tools).toEqual([])
  })

  it('extracts identifier-shaped tools from a tools section and server.tool() calls', () => {
    const readme = [
      '## Available tools',
      '',
      '- `arcmira_describe` - Describe the account and its monitors',
      '- **searchRepos**: Search repositories by keyword',
      '',
      '## Example',
      '',
      "server.tool('get_issue', 'Fetch one issue by number')",
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([
      { name: 'arcmira_describe', description: 'Describe the account and its monitors' },
      { name: 'searchRepos', description: 'Search repositories by keyword' },
      { name: 'get_issue', description: 'Fetch one issue by number' },
    ])
  })

  // Every case below is a shape stored in prod by the previous patterns, which
  // accepted `word` + separator + text anywhere in the README.
  it('does not take emphasised prose words as tools (ffmpeg-skill)', () => {
    const readme = [
      '## Why',
      '',
      'The agent is the **hands**: it cuts, measures and exports files.',
      '- **unknown**: never `missing`, never silently `available`.',
      '`refuses` - a cut point may move to a measured beat.',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })

  it('does not take argument, field or config names as tools', () => {
    const readme = [
      '## Response fields',
      '',
      '- `status`: `found`, `not_yet_in_force`, `repealed`',
      '- `retry_after_seconds`: how long to wait before the next call',
      '',
      '## Configuration',
      '',
      '| Key | Meaning |',
      '|---|---|',
      '| `seedVolumes` | volumes copied from the main checkout |',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })

  it('does not pair a name with the code fence on the next line', () => {
    const readme = ['## Tools', '', '`mcpServers`:', '```json', '{ "mcpServers": {} }', '```'].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })

  it('ignores list-shaped lines inside fenced code blocks', () => {
    const readme = ['## Tools', '', '```yaml', '- `not_a_tool`: just an example value', '```'].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })

  it('reads identifier sub-headings as the tools and leaves their argument lists alone', () => {
    const readme = [
      '## Tools',
      '',
      '### `get_issue`',
      '',
      'Fetch one issue by number.',
      '',
      '- `owner`: repository owner',
      '- `issue_number`: the issue to fetch',
      '',
      '### list_issues',
      'List the open issues of a repository.',
      '',
      '## License',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([
      { name: 'get_issue', description: 'Fetch one issue by number.' },
      { name: 'list_issues', description: 'List the open issues of a repository.' },
    ])
  })

  it('reads tool tables, but not argument tables or nested argument items', () => {
    const readme = [
      '## MCP Tools',
      '',
      '### Issues',
      '',
      '| Tool | Description |',
      '| --- | --- |',
      '| `create_issue` | Open a new issue |',
      '| `invoice_pdf`: invoice from line items | 20 credits |',
      '',
      '- `close_issue` — Close an issue',
      '  - `reason`: why it is being closed',
      '',
      '| Parameter | Type |',
      '| --- | --- |',
      '| `issue_number` | number, required |',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([
      { name: 'create_issue', description: 'Open a new issue' },
      { name: 'invoice_pdf', description: 'invoice from line items' },
      { name: 'close_issue', description: 'Close an issue' },
    ])
  })

  it('reads a list that its lead-in line announces as tools (n8n-lint)', () => {
    const readme = [
      '## Use it as an MCP server',
      '',
      'Tools it gives your AI app:',
      '',
      '- `lint_n8n_workflow`: Check an n8n workflow for problems before import.',
      '- `list_n8n_triggers`: List every trigger node.',
      '',
      'It is also listed in the official MCP Registry.',
      '',
      '- `registry_name`: not part of the list above',
    ].join('\n')
    expect(extractToolsWithRegex(readme).tools.map(t => t.name)).toEqual([
      'lint_n8n_workflow',
      'list_n8n_triggers',
    ])
  })

  it('does not read a toolchain section as the tool list', () => {
    const readme = ['## Required tools', '', '- `pnpm`: version 9 or newer', '- `uvx`: for the Python helper'].join('\n')
    expect(extractToolsWithRegex(readme).tools).toEqual([])
  })
})

describe('isPlausibleToolName', () => {
  it('accepts callable names and rejects headings and sentences', () => {
    for (const ok of ['get_issue', 'GetIssue', 'repo.search', 'fs/read-file']) expect(isPlausibleToolName(ok)).toBe(true)
    for (const bad of ['Getting Started', 'Troubleshooting:', '42', 'a', '']) expect(isPlausibleToolName(bad)).toBe(false)
  })
})
