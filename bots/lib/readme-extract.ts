/**
 * Pure README parsers shared by `extract-install-info` and `extract-schemas`.
 *
 * They live here rather than in the bots because each bot builds an admin
 * client and calls `main()` at module scope, so neither can be imported by a
 * test — the same reason `lib/registry-schema.ts` exists as its own module.
 */

import { NPM_PACKAGE_DENYLIST } from '../../lib/npm-package-denylist'

export type RegexExtraction = {
  tools: Array<{ name: string; description: string }>
  resources: never[]
  prompts: never[]
}

// Installer tooling, package managers and runtimes that are never the actual
// MCP server package. Shared with the homepage trending query so the two can
// not drift — see lib/npm-package-denylist.ts for why pnpm is on the list.
export const NPX_SKIP_PACKAGES = new Set(NPM_PACKAGE_DENYLIST)

export function extractNpmPackage(readme: string): string | null {
  // Handle: npx @smithery/cli install @actual/package
  // or: npx -y @smithery/cli install @actual/package
  const smitheryInstall = readme.match(/npx\s+(?:-y\s+)?@smithery\/cli\s+install\s+(@[\w.-]+\/[\w.-]+|[\w][\w.-]*)/m)
  if (smitheryInstall) return smitheryInstall[1]

  // Match: npx -y @scope/package or npx @scope/package
  // The trailing lookahead rejects a name that is really the scheme of an npm
  // install spec: `npx -y github:owner/repo` runs straight from GitHub, and
  // without it the bare `github` was taken as the package (#186), which then
  // pulled in the unrelated `github` package's downloads and advisories.
  const npxMatch = readme.match(/npx\s+(?:-y\s+)?(@[\w.-]+\/[\w.-]+|[\w][\w.-]*)(?![\w.:/-])/m)
  if (npxMatch) {
    const pkg = npxMatch[1]
    if (!NPX_SKIP_PACKAGES.has(pkg)) return pkg
  }

  // Match: npm install @scope/package
  // The skip check matters most here: a "Prerequisites" section reading
  // `npm install -g pnpm` is about the toolchain, not about this server, and
  // without the guard it was scraped as the server's own package.
  const npmInstall = readme.match(/npm\s+install\s+(?:-[gD]\s+)?(@[\w.-]+\/[\w.-]+|[\w][\w.-]*)(?![\w.:/-])/m)
  if (npmInstall && !NPX_SKIP_PACKAGES.has(npmInstall[1])) return npmInstall[1]

  // Match from package.json "name" field if present
  const pkgName = readme.match(/"name"\s*:\s*"(@[\w.-]+\/[\w.-]+|[\w][\w.-]*)"/m)
  if (pkgName && pkgName[1].includes('mcp') && !NPX_SKIP_PACKAGES.has(pkgName[1])) return pkgName[1]

  return null
}

// MCP tool names are identifiers (`get_issue`, `searchRepos`, `arcmira_describe`),
// not Title Case words. The README section titles the old patterns picked up —
// `Study`, `License`, `Connect`, `Tools`, `Gates` (#176, #186) — all start with
// a capital, so requiring a lowercase start is what keeps them out.
const TOOL_NAME = /^[a-z][a-zA-Z0-9_-]{2,58}$/

/**
 * Loose shape check for a tool name the MODEL returned. Unlike the regex path
 * there is no reason to demand a lowercase start (a server may really name a
 * tool `GetIssue`), but a name with spaces or punctuation is a heading or a
 * sentence, never something a client can call.
 */
export function isPlausibleToolName(name: string): boolean {
  return /^[A-Za-z][\w.\/-]{1,63}$/.test(name)
}

// A heading that introduces the server's tool list. "Tools" also heads
// sections about the toolchain a contributor needs, hence the second pattern.
const TOOL_HEADING = /\btools?\b/i
const NOT_A_TOOL_LIST = /requir|prerequisit|develop|\bdev\b|build|install|compatib|support/i
// First header cell of a table that documents arguments, not tools.
const PARAM_TABLE_HEADER = /param|argument|\barg\b|field|option|variable|setting|flag|\bkey\b|property|input/i

const stripInline = (s: string) =>
  s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/<[^>]+>/g, '').trim()

/** `name` when the text is exactly one identifier, optionally in backticks/bold. */
function soleIdentifier(text: string): string | null {
  const m = text.trim().match(/^[`*]*([A-Za-z][\w-]*)[`*]*(?:\s*\(.*\))?$/)
  return m && TOOL_NAME.test(m[1]) ? m[1] : null
}

// `- \`name\`: text` / `1. **name** - text`, at the top level of a list only
// (indent < 2): deeper items are a tool's arguments.
const LIST_ITEM = /^ ?(?:[-*+]|\d+\.)\s+([`*]+[A-Za-z][\w-]*[`*]+)(?:\s*\([^)]*\))?[ \t]*[-:–—][ \t]*(\S.*)$/
// A table cell that carries name and description together: `` `name`: text ``.
const NAME_AND_TEXT = /^([`*]+[A-Za-z][\w-]*[`*]+)[ \t]*[-:–—][ \t]*(\S.*)$/

function cleanDescription(raw: string): string | null {
  const d = stripInline(raw).replace(/^[-:–—|\s]+/, '').replace(/\s*\|.*$/, '').trim()
  return d.length > 5 ? d.slice(0, 300) : null
}

/**
 * Regex fallback for when no model is available. In production this has been
 * the ONLY extractor — the workflow's ANTHROPIC_API_KEY secret is empty — so
 * its precision is what the catalog's tool lists actually are.
 *
 * The earlier version accepted any `` `word` - text `` or `**word**: text`
 * anywhere in the README. That is also how prose emphasis (`**hands**: it
 * cuts, measures…`), argument lists (`` `status`: `found`, `repealed` ``) and
 * config keys (`` `mcpServers`: `` followed by a code fence) are written, and
 * all of them were stored as tools. A lowercase identifier is not evidence of
 * a tool; where it sits is. So markdown is only read inside a section whose
 * heading says it lists tools, and inside that section by structure:
 *
 *  - identifier sub-headings (`### get_issue`) are the tools, and the lists
 *    under them are their arguments, so nothing else is read; otherwise
 *  - table rows (first cell = name) and top-level list items are the tools,
 *    and anything indented under an item is an argument.
 *
 * A list outside such a section counts too when the line introducing it says
 * so ("Tools it gives your AI app:").
 *
 * `server.tool('name', 'desc')` calls are still read anywhere: that is code.
 * A README that documents its tools some other way yields nothing, which
 * leaves `tools = '[]'` — an honest blank that a model run can fill later.
 */
export function extractToolsWithRegex(readme: string): RegexExtraction {
  const tools: Array<{ name: string; description: string }> = []
  const add = (name: string, rawDescription: string) => {
    const description = cleanDescription(rawDescription)
    if (description) tools.push({ name, description })
  }

  // Fenced blocks go first: a `# comment` in a shell snippet is not a heading
  // and a `- flag: value` in YAML is not a list of tools.
  const lines = readme.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, '').split(/\r?\n/)

  type Section = { level: number; body: string[] }
  const sections: Section[] = []
  let open: Section | null = null
  for (const line of lines) {
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*$/)
    if (h && open && h[1].length <= open.level) open = null
    if (h && !open) {
      const title = stripInline(h[2])
      if (TOOL_HEADING.test(title) && !NOT_A_TOOL_LIST.test(title)) {
        open = { level: h[1].length, body: [] }
        sections.push(open)
      }
      continue
    }
    open?.body.push(line)
  }

  for (const { body } of sections) {
    const fromHeadings: Array<[string, string]> = []
    const fromRows: Array<[string, string]> = []
    let tableIsParams = false
    body.forEach((line, i) => {
      const h = line.match(/^#{1,6}\s+(.*?)\s*#*$/)
      if (h) {
        const name = soleIdentifier(h[1])
        // Description = the first line of prose under the heading.
        const next = body.slice(i + 1).find(l => l.trim() !== '')
        if (name && next && !/^(#|\||\s*[-*+]\s|\s*\d+\.\s)/.test(next)) fromHeadings.push([name, next])
        return
      }
      if (/^\s*\|/.test(line)) {
        const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
        const isHeader = /^\s*\|[\s:|-]+\|?\s*$/.test(body[i + 1] ?? '')
        if (isHeader) tableIsParams = PARAM_TABLE_HEADER.test(cells[0])
        if (isHeader || tableIsParams) return
        const joined = (cells[0] ?? '').match(NAME_AND_TEXT)
        const name = soleIdentifier(joined ? joined[1] : cells[0] ?? '')
        const description = joined ? joined[2] : cells[1]
        if (name && description) fromRows.push([name, description])
        return
      }
      const item = line.match(LIST_ITEM)
      const name = item && soleIdentifier(item[1])
      if (item && name) fromRows.push([name, item[2]])
    })
    for (const [name, description] of fromHeadings.length ? fromHeadings : fromRows) add(name, description)
  }

  // Lists announced as tools by their lead-in line, wherever they sit. Short
  // lines only: a long sentence that happens to mention tools and end in a
  // colon ("The generic table tools (…) work out the tier from the target:")
  // introduces something else.
  lines.forEach((line, i) => {
    if (line.trim().length > 80) return
    if (!/\btools?\b[^.]*:\s*$/i.test(line) || /^\s*([-*+]|\d+\.|#|\|)/.test(line) || NOT_A_TOOL_LIST.test(line)) return
    for (let j = i + 1; j < lines.length; j++) {
      const item = lines[j].match(LIST_ITEM)
      const name = item && soleIdentifier(item[1])
      if (item && name) add(name, item[2])
      // Blank lines and indented continuations stay inside the list.
      else if (lines[j].trim() !== '' && !/^\s{2,}\S/.test(lines[j]) && !/^ ?(?:[-*+]|\d+\.)\s/.test(lines[j])) break
    }
  })

  const call = /server\.(?:tool|registerTool)\(\s*['"]([\w-]+)['"]\s*,\s*['"]([^'"]+)['"]/g
  let match
  while ((match = call.exec(readme)) !== null) {
    if (TOOL_NAME.test(match[1])) add(match[1], match[2])
  }

  // Deduplicate
  const seen = new Set<string>()
  const unique = tools.filter(t => {
    if (seen.has(t.name)) return false
    seen.add(t.name)
    return true
  })

  return { tools: unique, resources: [], prompts: [] }
}
