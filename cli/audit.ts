/**
 * `mcppedia audit` — look up every MCP server in a client config on MCPpedia.
 *
 * Privacy contract: the only things that leave the machine are npm package
 * names, PyPI package names and the HOST of a remote endpoint. Never env
 * values, headers, other args, or a URL's path and query (hosted MCP URLs
 * routinely carry an API key there). Paths are compared locally against what
 * the catalog returns.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

export const SITE = 'https://mcppedia.org'
export const WATCH_URL = `${SITE}/watch`
/** Matches MAX_LOOKUP_VALUES in app/api/v1/servers/route.ts. */
const BATCH = 25

export type Identifier =
  | { kind: 'npm'; value: string }
  | { kind: 'pip'; value: string }
  /** `value` is the canonical endpoint, compared locally; only `host` is sent. */
  | { kind: 'url'; value: string; host: string }

export interface ConfigEntry {
  /** Key under `mcpServers`. */
  name: string
  /** Config file it came from. */
  config: string
  identifier: Identifier | null
  /** Why there is no identifier, or why the lookup found nothing. */
  reason?: string
}

export interface CatalogRow {
  slug: string
  name: string
  npm_package: string | null
  pip_package: string | null
  remote_url: string | null
  score_total: number | null
  cve_count: number | null
  health_status: string | null
}

export interface Finding {
  name: string
  config: string
  kind: Identifier['kind']
  identifier: string
  slug: string
  server: string
  score: number | null
  advisories: number
  health: string
  url: string
}

export interface Unmatched {
  name: string
  config: string
  reason: string
}

export interface AuditReport {
  configs: string[]
  servers: Finding[]
  unmatched: Unmatched[]
  summary: { matched: number; unmatched: number; with_advisories: number }
  watch: string
}

// ---------------------------------------------------------------------------
// Config → identifiers
// ---------------------------------------------------------------------------

const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/
/** stdio→HTTP bridges: the server being run is the URL in their args. */
const REMOTE_BRIDGES = new Set(['mcp-remote', 'supergateway'])
/** Flags that consume the next arg, per runner. */
const NPX_VALUE_FLAGS = new Set(['-c', '--call', '--registry', '--node-options', '--cache', '--userconfig'])
const UVX_VALUE_FLAGS = new Set([
  '--with', '--with-editable', '--with-requirements', '--python', '-p', '--index', '--index-url', '-i',
  '--extra-index-url', '--default-index', '--directory', '--project', '--env-file', '--find-links', '-f',
  '--python-preference', '--cache-dir', '--config-file', '--constraint', '-c', '--refresh-package',
])
const PIPX_VALUE_FLAGS = new Set(['--spec', '--python', '--pip-args', '--index-url', '-i'])

export function normalizePipName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function binName(command: string): string {
  const base = command.split(/[\\/]/).pop() ?? command
  return base.toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, '')
}

/** `@scope/name@1.2.3` → `@scope/name`; null for paths, tarballs, git and URL specs. */
export function npmNameFromSpec(spec: string): string | null {
  if (/^[./~]/.test(spec) || spec.includes(':') || spec.endsWith('.tgz')) return null
  const at = spec.lastIndexOf('@')
  const name = (at > 0 ? spec.slice(0, at) : spec).toLowerCase()
  return name.length <= 214 && NPM_NAME.test(name) ? name : null
}

/** `pkg[extra]==1.2`, `pkg@latest` → `pkg`; null for paths, git and URL specs. */
export function pipNameFromSpec(spec: string): string | null {
  if (/^[./~]/.test(spec) || spec.includes('://') || spec.startsWith('git+')) return null
  const m = spec.match(/^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?:$|[[=<>~!@ ])/)
  return m ? m[1].toLowerCase() : null
}

function isPrivateHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '')
  return (
    h === 'localhost' || !h.includes('.') || h.includes(':') ||
    /\.(local|localhost|internal|lan|home|test)$/.test(h) ||
    /^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  )
}

/**
 * Host + path with the transport suffix dropped, so the same service matches
 * whether the config says `/mcp`, `/sse` or neither. Query and fragment are
 * discarded. Null when it is not an http(s) URL.
 */
export function canonicalRemote(raw: string | null | undefined): string | null {
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(mcp|sse)$/i, '')
  return `${url.host.toLowerCase()}${path}`
}

type Derived = { identifier: Identifier } | { reason: string }

function fromUrl(raw: string): Derived {
  const canonical = canonicalRemote(raw)
  if (!canonical) return { reason: 'URL is not http(s)' }
  const url = new URL(raw)
  if (isPrivateHost(url.hostname.toLowerCase())) return { reason: 'local or private endpoint' }
  return { identifier: { kind: 'url', value: canonical, host: url.host.toLowerCase() } }
}

/** First positional arg, honouring `--package`/`--from` style flags. */
function packageArg(args: string[], pick: string[], valueFlags: Set<string>): { spec: string | null; rest: string[] } {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (pick.includes(arg)) return { spec: args[i + 1] ?? null, rest: args.slice(i + 2) }
    const eq = pick.find(flag => flag.startsWith('--') && arg.startsWith(`${flag}=`))
    if (eq) return { spec: arg.slice(eq.length + 1), rest: args.slice(i + 1) }
    if (valueFlags.has(arg)) { i++; continue }
    if (arg.startsWith('-')) continue
    return { spec: arg, rest: args.slice(i + 1) }
  }
  return { spec: null, rest: [] }
}

/** What one `mcpServers` entry runs, as something the catalog can be asked about. */
export function deriveIdentifier(entry: unknown): Derived {
  if (!isRecord(entry)) return { reason: 'entry is not an object' }

  const url = [entry.url, entry.serverUrl].find((v): v is string => typeof v === 'string' && v.length > 0)
  if (url) return fromUrl(url)

  if (typeof entry.command !== 'string' || !entry.command.trim()) return { reason: 'no command or url' }
  let args = Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === 'string') : []
  let bin = binName(entry.command.trim())
  // Some configs put the whole command line in `command`. Only split when there
  // are no args, so a runner path with spaces (`C:\Program Files\…`) stays whole.
  const words = entry.command.trim().split(/\s+/)
  if (args.length === 0 && words.length > 1) {
    bin = binName(words[0])
    args = words.slice(1)
  }

  // Windows: `cmd /c npx …`
  if (bin === 'cmd' && args[0]?.toLowerCase() === '/c' && args[1]) {
    bin = binName(args[1])
    args = args.slice(2)
  }

  let runner: 'npm' | 'pip' | null = null
  let valueFlags = NPX_VALUE_FLAGS
  let pick = ['-p', '--package']
  if (bin === 'npx' || bin === 'bunx') runner = 'npm'
  else if ((bin === 'pnpm' || bin === 'yarn') && args[0] === 'dlx') { runner = 'npm'; args = args.slice(1) }
  else if (bin === 'bun' && args[0] === 'x') { runner = 'npm'; args = args.slice(1) }
  else if (bin === 'uvx') { runner = 'pip'; valueFlags = UVX_VALUE_FLAGS; pick = ['--from'] }
  else if (bin === 'uv' && args[0] === 'tool' && args[1] === 'run') {
    runner = 'pip'; valueFlags = UVX_VALUE_FLAGS; pick = ['--from']; args = args.slice(2)
  } else if (bin === 'pipx' && args[0] === 'run') {
    runner = 'pip'; valueFlags = PIPX_VALUE_FLAGS; pick = ['--spec']; args = args.slice(1)
  }
  if (!runner) return { reason: `local command (${bin})` }

  const { spec, rest } = packageArg(args, pick, valueFlags)
  if (!spec) return { reason: `no package in ${bin} args` }

  if (runner === 'pip') {
    const name = pipNameFromSpec(spec)
    return name ? { identifier: { kind: 'pip', value: name } } : { reason: `${bin} runs a path or git source` }
  }
  const name = npmNameFromSpec(spec)
  if (!name) return { reason: `${bin} runs a path or git source` }
  if (REMOTE_BRIDGES.has(name)) {
    const target = rest.find(a => /^https?:\/\//i.test(a))
    return target ? fromUrl(target) : { reason: `${name} with no remote URL` }
  }
  return { identifier: { kind: 'npm', value: name } }
}

/** Entries of one config file. Throws on invalid JSON. */
export function parseConfig(text: string, config: string): ConfigEntry[] {
  const json: unknown = JSON.parse(text)
  if (!isRecord(json)) return []
  // `mcpServers` everywhere except VS Code's mcp.json, which uses `servers`.
  const servers = isRecord(json.mcpServers) ? json.mcpServers : isRecord(json.servers) ? json.servers : {}
  return Object.entries(servers).map(([name, entry]) => {
    const derived = deriveIdentifier(entry)
    return 'identifier' in derived
      ? { name, config, identifier: derived.identifier }
      : { name, config, identifier: null, reason: derived.reason }
  })
}

// ---------------------------------------------------------------------------
// Catalog lookup
// ---------------------------------------------------------------------------

const PARAM: Record<Identifier['kind'], string> = { npm: 'npm_package', pip: 'pip_package', url: 'remote_host' }

/** The exact strings sent to the API for one kind — package names or hosts, nothing else. */
export function lookupTerms(entries: ConfigEntry[], kind: Identifier['kind']): string[] {
  const terms = entries.flatMap(e => {
    if (e.identifier?.kind !== kind) return []
    return [e.identifier.kind === 'url' ? e.identifier.host : e.identifier.value]
  })
  return [...new Set(terms)]
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/**
 * One request per kind (per 25 terms), kept separate on purpose: the API only
 * vouches for a row against the parameter it was asked about, so npm rows are
 * never matched from a host lookup or the other way round.
 */
export async function fetchCatalog(
  entries: ConfigEntry[],
  fetchImpl: FetchLike,
  apiBase: string = SITE,
): Promise<Record<Identifier['kind'], CatalogRow[]>> {
  const result: Record<Identifier['kind'], CatalogRow[]> = { npm: [], pip: [], url: [] }
  for (const kind of ['npm', 'pip', 'url'] as const) {
    const terms = lookupTerms(entries, kind)
    for (let i = 0; i < terms.length; i += BATCH) {
      const query = `${PARAM[kind]}=${terms.slice(i, i + BATCH).map(encodeURIComponent).join(',')}&limit=100`
      const res = await fetchImpl(`${apiBase}/api/v1/servers?${query}`)
      if (!res.ok) throw new Error(`MCPpedia API returned ${res.status}`)
      const body = await res.json()
      if (isRecord(body) && Array.isArray(body.servers)) result[kind].push(...(body.servers as CatalogRow[]))
    }
  }
  return result
}

function findRow(id: Identifier, catalog: Record<Identifier['kind'], CatalogRow[]>): CatalogRow | undefined {
  if (id.kind === 'npm') return catalog.npm.find(r => r.npm_package?.toLowerCase() === id.value)
  if (id.kind === 'pip') {
    const wanted = normalizePipName(id.value)
    return catalog.pip.find(r => r.pip_package != null && normalizePipName(r.pip_package) === wanted)
  }
  return catalog.url
    .filter(r => canonicalRemote(r.remote_url) === id.value)
    .sort((a, b) => (b.score_total ?? 0) - (a.score_total ?? 0))[0]
}

const NOT_FOUND: Record<Identifier['kind'], (id: Identifier) => string> = {
  npm: id => `npm package ${id.value} has no verified MCPpedia entry`,
  pip: id => `PyPI package ${id.value} has no verified MCPpedia entry`,
  url: id => `no MCPpedia entry for this endpoint on ${(id as { host: string }).host}`,
}

export function buildReport(
  configs: string[],
  entries: ConfigEntry[],
  catalog: Record<Identifier['kind'], CatalogRow[]>,
): AuditReport {
  const servers: Finding[] = []
  const unmatched: Unmatched[] = []
  for (const entry of entries) {
    const id = entry.identifier
    const row = id ? findRow(id, catalog) : undefined
    if (!id || !row) {
      unmatched.push({
        name: entry.name,
        config: entry.config,
        reason: id ? NOT_FOUND[id.kind](id) : entry.reason ?? 'unrecognized entry',
      })
      continue
    }
    servers.push({
      name: entry.name,
      config: entry.config,
      kind: id.kind,
      // The endpoint path stays out of the report too: it can hold a key.
      identifier: id.kind === 'url' ? id.host : id.value,
      slug: row.slug,
      server: row.name,
      score: row.score_total,
      advisories: row.cve_count ?? 0,
      health: row.health_status ?? 'unknown',
      url: `${SITE}/s/${row.slug}`,
    })
  }
  return {
    configs,
    servers,
    unmatched,
    summary: {
      matched: servers.length,
      unmatched: unmatched.length,
      with_advisories: servers.filter(s => s.advisories > 0).length,
    },
    watch: WATCH_URL,
  }
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** `shorten` only changes how config paths are printed. */
export function formatReport(report: AuditReport, shorten: (path: string) => string = p => p): string {
  const lines: string[] = []
  const total = report.servers.length + report.unmatched.length
  lines.push(
    `MCPpedia audit: ${plural(total, 'server', 'servers')} in ${plural(report.configs.length, 'config file', 'config files')}`,
    '',
  )
  for (const config of report.configs) {
    const found = report.servers.filter(s => s.config === config)
    if (found.length === 0) continue
    lines.push(shorten(config))
    const nameWidth = Math.max(...found.map(s => s.name.length))
    for (const s of found) {
      const advisories = s.advisories > 0 ? plural(s.advisories, 'open advisory', 'open advisories') : 'no open advisories'
      lines.push(
        `  ${s.advisories > 0 ? '!' : ' '} ${s.name.padEnd(nameWidth)}  score ${String(s.score ?? 'n/a').padStart(3)}/100  ${advisories}  ${s.health}`,
        `      ${s.identifier}  ->  ${s.url}`,
      )
    }
    lines.push('')
  }
  if (report.unmatched.length > 0) {
    lines.push(`Not checked (${report.unmatched.length})`)
    const nameWidth = Math.max(...report.unmatched.map(u => u.name.length))
    for (const u of report.unmatched) lines.push(`    ${u.name.padEnd(nameWidth)}  ${u.reason}${report.configs.length > 1 ? `  [${shorten(u.config)}]` : ''}`)
    lines.push('')
  }
  const { matched, with_advisories } = report.summary
  lines.push(
    matched === 0
      ? 'No configured server matched the MCPpedia catalog.'
      : with_advisories > 0
        ? `${with_advisories} of ${plural(matched, 'matched server', 'matched servers')} ${with_advisories === 1 ? 'has' : 'have'} open advisories.`
        : `No open advisories across ${plural(matched, 'matched server', 'matched servers')}.`,
    `Get alerted when this changes: ${WATCH_URL}`,
  )
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Command
// ---------------------------------------------------------------------------

export function claudeDesktopConfigPath(home: string, platform: string, env: Record<string, string | undefined>): string {
  if (platform === 'win32') return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  return join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'Claude', 'claude_desktop_config.json')
}

export interface AuditOptions {
  /** Args after `audit`. */
  args: string[]
  cwd: string
  home: string
  platform: string
  env: Record<string, string | undefined>
  fetch: FetchLike
  log: (line: string) => void
  error: (line: string) => void
}

/** Exit code: 0 clean, 1 a matched server has an open advisory, 2 the audit could not run. */
export async function runAudit(opts: AuditOptions): Promise<number> {
  const json = opts.args.includes('--json')
  const positional = opts.args.filter(a => !a.startsWith('-'))
  const unknown = opts.args.find(a => a.startsWith('-') && a !== '--json')
  if (unknown || positional.length > 1) {
    opts.error(unknown ? `Unknown option: ${unknown}` : 'Usage: mcppedia audit [path] [--json]')
    return 2
  }

  let paths: string[]
  if (positional[0]) {
    let target = resolve(opts.cwd, positional[0])
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, '.mcp.json')
    if (!existsSync(target)) {
      opts.error(`Config not found: ${target}`)
      return 2
    }
    paths = [target]
  } else {
    paths = [
      join(opts.cwd, '.mcp.json'),
      join(opts.home, '.cursor', 'mcp.json'),
      claudeDesktopConfigPath(opts.home, opts.platform, opts.env),
    ].filter(p => existsSync(p))
    if (paths.length === 0) {
      opts.error('No MCP config found (looked for ./.mcp.json, ~/.cursor/mcp.json and the Claude Desktop config).')
      opts.error('Pass a path: mcppedia audit path/to/mcp.json')
      return 2
    }
  }

  const entries: ConfigEntry[] = []
  for (const path of paths) {
    try {
      entries.push(...parseConfig(readFileSync(path, 'utf-8'), path))
    } catch {
      opts.error(`Could not parse ${path} as JSON`)
      return 2
    }
  }

  let report: AuditReport
  try {
    const apiBase = (opts.env.MCPPEDIA_API_URL ?? SITE).replace(/\/+$/, '')
    report = buildReport(paths, entries, await fetchCatalog(entries, opts.fetch, apiBase))
  } catch (err) {
    opts.error(`Audit failed: ${(err as Error).message}`)
    return 2
  }

  const shorten = (path: string) =>
    path.startsWith(opts.cwd + sep) ? relative(opts.cwd, path)
      : path.startsWith(opts.home + sep) ? `~${path.slice(opts.home.length)}`
        : path
  opts.log(json ? JSON.stringify(report, null, 2) : formatReport(report, shorten))
  return report.summary.with_advisories > 0 ? 1 : 0
}
