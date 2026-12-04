import { describe, it, expect } from 'vitest'
import { normalizeTools, parseRpcBody, parseServerCard, probeRemote } from '@/bots/lib/remote-probe'

const schema = { type: 'object', properties: { q: { type: 'string' } } }

type Route = (init?: RequestInit) => Response
/** A fetch that answers by URL and JSON-RPC method, and records what it was asked. */
function fakeFetch(routes: { card?: Route; initialize?: Route; list?: Route }) {
  const calls: string[] = []
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/.well-known/mcp/server-card.json')) {
      calls.push('card')
      return routes.card?.(init) ?? new Response('not found', { status: 404 })
    }
    const method = JSON.parse(String(init?.body ?? '{}')).method as string
    calls.push(method)
    if (method === 'initialize') return routes.initialize?.(init) ?? new Response('', { status: 500 })
    if (method === 'tools/list') return routes.list?.(init) ?? new Response('', { status: 500 })
    return new Response('', { status: 202 })
  }) as typeof fetch
  return { impl, calls }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const sse = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } })

describe('normalizeTools', () => {
  it('maps inputSchema to input_schema and falls back to the title', () => {
    expect(normalizeTools([
      { name: 'search', description: 'Find things', inputSchema: schema },
      { name: 'me', title: 'Who am I' },
    ])).toEqual([
      { name: 'search', description: 'Find things', input_schema: schema },
      { name: 'me', description: 'Who am I' },
    ])
  })

  it('drops headings, sentences, duplicates and non-objects', () => {
    const tools = normalizeTools([{ name: 'Getting started guide' }, { name: 'a' }, 'x', { name: 'ok_tool' }, { name: 'ok_tool' }])
    expect(tools.map(t => t.name)).toEqual(['ok_tool'])
  })

  it('returns nothing for a non-array', () => {
    expect(normalizeTools({ tools: [] })).toEqual([])
  })
})

describe('parseServerCard', () => {
  it('reads tools and a required auth block', () => {
    const card = { tools: [{ name: 'post', description: 'Post it' }], authentication: { required: true, schemes: ['oauth2'] } }
    expect(parseServerCard(card)).toEqual({ tools: [{ name: 'post', description: 'Post it' }], authRequired: true })
  })

  it('treats a declared auth type as required, and required:false as no evidence', () => {
    expect(parseServerCard({ authentication: { type: 'oauth2' } }).authRequired).toBe(true)
    expect(parseServerCard({ authentication: { required: false, schemes: ['oauth2'] } }).authRequired).toBeNull()
    expect(parseServerCard({ toolCount: 12 })).toEqual({ tools: [], authRequired: null })
    expect(parseServerCard({ authentication: { type: 'none' } }).authRequired).toBeNull()
    expect(parseServerCard({ authentication: { schemes: [] } }).authRequired).toBeNull()
  })
})

describe('parseRpcBody', () => {
  it('reads plain JSON and the data line of an SSE event', () => {
    expect(parseRpcBody('{"result":{"tools":[]}}')).toEqual({ result: { tools: [] } })
    expect(parseRpcBody('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n\n')).toMatchObject({ result: { tools: [] } })
    expect(parseRpcBody('<html>oops</html>')).toBeNull()
  })
})

describe('probeRemote', () => {
  it('reads the server card when the endpoint wants OAuth first (#205)', async () => {
    const { impl } = fakeFetch({
      initialize: () => json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer resource_metadata="x"' }),
      card: () => json({ tools: [{ name: 'post', description: 'Post it', inputSchema: schema }], authentication: { required: true } }),
    })
    expect(await probeRemote('https://example.com/mcp', impl)).toEqual({
      tools: [{ name: 'post', description: 'Post it', input_schema: schema }],
      toolsSource: 'server-card',
      authRequired: true,
    })
  })

  it('marks auth from a 401 even when there is no card to read tools from (#203)', async () => {
    const { impl } = fakeFetch({ initialize: () => json({}, 401) })
    expect(await probeRemote('https://example.com/mcp', impl)).toEqual({ tools: [], toolsSource: null, authRequired: true })
  })

  it('prefers the live tools/list over the card, and passes the session id on (#198)', async () => {
    let listSession: string | null = null
    const { impl } = fakeFetch({
      initialize: () => sse({ result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 'abc' }),
      list: init => {
        listSession = new Headers(init?.headers).get('mcp-session-id')
        return sse({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'live_tool', description: 'From the server' }] } })
      },
      card: () => json({ tools: [{ name: 'card_tool', description: 'From the card' }], authentication: { required: true } }),
    })
    const result = await probeRemote('https://example.com/api/v1/mcp', impl)
    expect(result.toolsSource).toBe('tools/list')
    expect(result.tools.map(t => t.name)).toEqual(['live_tool'])
    expect(result.authRequired).toBe(true) // the card's word stands when the live list is open
    expect(listSession).toBe('abc')
  })

  it('reports no evidence when nothing answers usefully', async () => {
    const { impl } = fakeFetch({})
    expect(await probeRemote('https://example.com/mcp', impl)).toEqual({ tools: [], toolsSource: null, authRequired: null })
  })

  it('ignores a body over the size cap instead of buffering it', async () => {
    const big = new Uint8Array(11_000_000)
    const { impl } = fakeFetch({ card: () => new Response(big, { status: 200 }) })
    expect(await probeRemote('https://example.com/mcp', impl)).toEqual({ tools: [], toolsSource: null, authRequired: null })
  })

  it('survives a fetch that throws', async () => {
    const impl = (async () => { throw new Error('ECONNRESET') }) as typeof fetch
    expect(await probeRemote('https://example.com/mcp', impl)).toEqual({ tools: [], toolsSource: null, authRequired: null })
  })

  it('never contacts a non-https endpoint', async () => {
    const { impl, calls } = fakeFetch({})
    await probeRemote('http://169.254.169.254/mcp', impl)
    await probeRemote('not a url', impl)
    expect(calls).toEqual([])
  })
})
