/**
 * Reads a hosted MCP server's tools and auth requirement from the server
 * itself, instead of guessing them from its README.
 *
 * Two sources, both unauthenticated:
 *  - the live endpoint: `initialize` then `tools/list`. A 401 answer means the
 *    server needs authorization (OAuth or a bearer token) before it lists
 *    anything.
 *  - the server card at `<origin>/.well-known/mcp/server-card.json`, which
 *    servers behind OAuth publish so clients can see the tools before signing
 *    in (#198, #205).
 *
 * The live list wins when both answer: it is what a client actually gets.
 */
import { isPlausibleToolName } from './readme-extract'

export interface ProbedTool {
  name: string
  description: string
  input_schema?: Record<string, unknown>
}

export interface ProbeResult {
  tools: ProbedTool[]
  toolsSource: 'tools/list' | 'server-card' | null
  /** true = the server demands auth; null = no evidence either way. Never false. */
  authRequired: true | null
}

type Fetch = typeof fetch

const TIMEOUT_MS = 10_000
// Cards carry full input schemas: Customermates' is 2.5 MB for 67 tools.
const MAX_BODY_BYTES = 10_000_000
const PROTOCOL_VERSION = '2025-06-18'
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Maps MCP tool definitions (camelCase `inputSchema`) to the stored shape. */
export function normalizeTools(raw: unknown): ProbedTool[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: ProbedTool[] = []
  for (const t of raw) {
    if (!isRecord(t) || typeof t.name !== 'string' || !isPlausibleToolName(t.name)) continue
    if (seen.has(t.name)) continue
    const description = [t.description, t.title].find(d => typeof d === 'string' && d.trim())
    const schema = t.inputSchema ?? t.input_schema
    seen.add(t.name)
    out.push({
      name: t.name,
      description: typeof description === 'string' ? description.trim() : '',
      ...(isRecord(schema) ? { input_schema: schema } : {}),
    })
  }
  return out
}

/** Tools and auth from a server card. Cards vary: some list only a count. */
export function parseServerCard(card: unknown): Evidence {
  if (!isRecord(card)) return { tools: [], authRequired: null }
  const auth = card.authentication
  // `required` decides when present. Without it, a named scheme counts as a
  // requirement, but `type: "none"` and an empty `schemes` list say the opposite.
  const declaresScheme = isRecord(auth) && (
    (typeof auth.type === 'string' && auth.type.toLowerCase() !== 'none') ||
    (Array.isArray(auth.schemes) && auth.schemes.length > 0)
  )
  const authRequired =
    isRecord(auth) && (auth.required === true || (auth.required === undefined && declaresScheme)) ? true : null
  return { tools: normalizeTools(card.tools), authRequired }
}

/** The JSON-RPC message in a response body, plain JSON or a single SSE event. */
export function parseRpcBody(body: string): unknown {
  const trimmed = body.trim()
  if (trimmed.startsWith('{')) {
    try { return JSON.parse(trimmed) } catch { return null }
  }
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    try {
      const msg = JSON.parse(line.slice(5))
      if (isRecord(msg) && ('result' in msg || 'error' in msg)) return msg
    } catch { /* keep looking */ }
  }
  return null
}

/** The body as text, or '' once it passes the cap: stops reading instead of buffering it all. */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      return ''
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function cardUrl(remoteUrl: string): string | null {
  try {
    const u = new URL(remoteUrl)
    if (u.protocol !== 'https:') return null
    return `${u.origin}/.well-known/mcp/server-card.json`
  } catch {
    return null
  }
}

async function fetchCard(remoteUrl: string, fetchImpl: Fetch): Promise<Evidence> {
  const url = cardUrl(remoteUrl)
  if (!url) return { tools: [], authRequired: null }
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } })
    if (!res.ok) return { tools: [], authRequired: null }
    return parseServerCard(JSON.parse(await readCapped(res)))
  } catch {
    return { tools: [], authRequired: null }
  }
}

type Evidence = { tools: ProbedTool[]; authRequired: true | null }

async function fetchLive(remoteUrl: string, fetchImpl: Fetch): Promise<Evidence> {
  const none: Evidence = { tools: [], authRequired: null }
  if (!cardUrl(remoteUrl)) return none // https only
  const post = (body: unknown, session?: string | null) =>
    fetchImpl(remoteUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        ...MCP_HEADERS,
        'mcp-protocol-version': PROTOCOL_VERSION,
        ...(session ? { 'mcp-session-id': session } : {}),
      },
      body: JSON.stringify(body),
    })
  try {
    const init = await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'mcppedia-probe', version: '1' } },
    })
    if (init.status === 401) return { tools: [], authRequired: true }
    if (!init.ok) return none
    await readCapped(init)
    const session = init.headers.get('mcp-session-id')
    // Required by the spec before other requests; servers that don't care ignore it.
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, session).then(r => r.text()).catch(() => {})
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, session)
    if (list.status === 401) return { tools: [], authRequired: true }
    if (!list.ok) return none
    const msg = parseRpcBody(await readCapped(list))
    const result = isRecord(msg) && isRecord(msg.result) ? msg.result : null
    return { tools: normalizeTools(result?.tools), authRequired: null }
  } catch {
    return none
  }
}

export async function probeRemote(remoteUrl: string, fetchImpl: Fetch = fetch): Promise<ProbeResult> {
  const [live, card] = await Promise.all([fetchLive(remoteUrl, fetchImpl), fetchCard(remoteUrl, fetchImpl)])
  const authRequired = live.authRequired ?? card.authRequired
  if (live.tools.length) return { tools: live.tools, toolsSource: 'tools/list', authRequired }
  if (card.tools.length) return { tools: card.tools, toolsSource: 'server-card', authRequired }
  return { tools: [], toolsSource: null, authRequired }
}
