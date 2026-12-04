/**
 * The admission rule for the discovery bot: is this package an MCP server?
 *
 * It lives here, apart from bots/discover.ts, for two reasons.
 *
 * 1. It has to be testable. discover.ts runs `main()` on import, so a rule
 *    defined there can only be exercised by running the bot against production.
 *
 * 2. It has to be un-skippable. On 2026-04-03 the bot inserted every npm search
 *    hit with no check at all — the filter did not exist until the next day —
 *    and npm's search is fuzzy, so a query like "mcp plugin" returns the most
 *    popular packages matching *either* word. That is how three
 *    `@babel/plugin-syntax-*` packages, `babel-plugin-macros` and
 *    `babel-plugin-module-resolver` became "MCP servers". The insert helpers
 *    now call this themselves, so no caller can reach an insert around it, and
 *    scripts/audit-non-mcp-rows.ts applies the same rule to the rows that
 *    arrived before it existed.
 *
 * The rule is deliberately a name-and-description keyword test: it costs no
 * network call and no model call, and it is the rule the bot has applied since
 * 2026-04-04. What changed is where it is enforced, plus one correction: the
 * "other meanings of MCP" list no longer rejects a package that spells the
 * protocol out (see FALSE_POSITIVE_KEYWORDS).
 */

/** Any one of these, anywhere in the text, is an MCP signal. */
export const MCP_KEYWORDS = [
  'mcp', 'model context protocol', 'modelcontextprotocol',
  'mcp server', 'mcp-server', 'mcp_server',
  'mcp tool', 'mcp plugin', 'fastmcp',
]

/**
 * Unambiguous spellings: nobody writes "mcp-server" or "Model Context Protocol"
 * about anything else. A bare "mcp" is not in this list.
 */
export const STRONG_MCP_KEYWORDS = [
  'model context protocol', 'modelcontextprotocol',
  'mcp server', 'mcp-server', 'mcp_server', 'fastmcp',
]

/**
 * "MCP" also abbreviates these. A match rejects a package whose only signal is
 * a bare "mcp" (`MCPTool`, "A tool for Minecraft pentesting"), but not one that
 * spells the protocol out: `minecraft-server-mcp`, "Model Context Protocol
 * server for Minecraft server management", is an MCP server about Minecraft.
 */
export const FALSE_POSITIVE_KEYWORDS = [
  'minecraft', 'minecraft server', 'multicraft',
  'media control protocol', 'master control program',
  'micro channel', 'mobile content provider',
]

type Text = string | null | undefined

function joinLower(texts: Text[]): string {
  return texts.filter(Boolean).join(' ').toLowerCase()
}

/** Does any of the given texts mention MCP? */
export function hasMcpSignal(...texts: Text[]): boolean {
  const lower = joinLower(texts)
  return MCP_KEYWORDS.some(kw => lower.includes(kw))
}

/**
 * Do the given texts use "MCP" for something else, without also spelling out
 * the protocol?
 */
export function hasFalsePositiveSignal(...texts: Text[]): boolean {
  const lower = joinLower(texts)
  if (STRONG_MCP_KEYWORDS.some(kw => lower.includes(kw))) return false
  return FALSE_POSITIVE_KEYWORDS.some(kw => lower.includes(kw))
}

/**
 * Admission rule for an npm or PyPI package: its name or its one-line
 * description must mention MCP, and must not be one of the other MCPs.
 */
export function isLikelyMcpPackage(name: string, description: Text): boolean {
  if (hasFalsePositiveSignal(name, description)) return false
  return hasMcpSignal(name, description)
}

/** The stored columns of a catalog row that can carry an MCP signal. */
export interface StoredRowEvidence {
  slug: string
  name: Text
  tagline: Text
  description?: Text
  npm_package: Text
  pip_package: Text
  github_url: Text
  tags?: string[] | null
  /** Set by sync-registry: the official MCP registry vouches for the row. */
  registry_id?: Text
}

export type RowVerdict =
  | { admit: true; reason: 'registry' | 'mcp-signal' }
  | { admit: false; reason: 'no-mcp-signal' | 'false-positive-keyword' }

/**
 * The same rule, applied to a row already in the catalog.
 *
 * A stored row has more evidence than a search hit, and all of it counts in
 * the row's favour: a registry id, or an MCP mention in any identifying
 * column. A row fails only when none of it is there.
 *
 * `total_tool_tokens` is deliberately NOT evidence: the three Babel plugins
 * that scored 90 carry 163 "tool tokens" and an efficiency grade of A against
 * an empty `tools` array.
 *
 * Confidence differs by source. For bot-npm and bot-pypi rows this is the
 * admission rule itself, on the same name and description. For bot-github rows
 * the bot admitted on repository topics, which are not stored, so a failure
 * there means "no surviving evidence", not "would have been rejected".
 */
export function judgeStoredRow(row: StoredRowEvidence): RowVerdict {
  if (row.registry_id) return { admit: true, reason: 'registry' }

  const texts: Text[] = [
    row.slug, row.name, row.tagline, row.description,
    row.npm_package, row.pip_package, row.github_url,
    ...(row.tags ?? []),
  ]
  if (!hasMcpSignal(...texts)) return { admit: false, reason: 'no-mcp-signal' }
  // Checked on the short fields only, as the bot does: a long README-derived
  // description that mentions Minecraft in passing is not a Minecraft server.
  if (hasFalsePositiveSignal(row.slug, row.name, row.tagline, row.npm_package, row.pip_package)) {
    return { admit: false, reason: 'false-positive-keyword' }
  }
  return { admit: true, reason: 'mcp-signal' }
}
