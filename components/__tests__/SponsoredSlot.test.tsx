// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import SponsoredSlot from '../SponsoredSlot'

const placement = {
  id: '11111111-1111-4111-8111-111111111111',
  sponsor_name: 'Acme',
  headline: 'Acme MCP',
  body: 'Hosted MCP servers.',
  server: { slug: 'acme-mcp', name: 'Acme MCP Server', score_total: 72 },
}

function mockFetch(placements: unknown[]) {
  const fn = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify({ placements }), { status: 200 }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SponsoredSlot', () => {
  it('renders nothing and records no view when the slot is unbooked', async () => {
    const fetchMock = mockFetch([])
    const { container } = render(<SponsoredSlot />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(container.innerHTML).toBe('')
  })

  it('labels the placement, links through the click counter and shows the real score', async () => {
    mockFetch([placement])
    render(<SponsoredSlot />)
    const link = await screen.findByRole('link', { name: /Acme MCP\s*Hosted MCP servers\./ })
    expect(screen.getByText(/Sponsored · Acme/)).toBeTruthy()
    expect(link.getAttribute('href')).toBe(`/api/placements/${placement.id}`)
    expect(link.getAttribute('rel')).toContain('sponsored')
    expect(link.getAttribute('rel')).toContain('nofollow')
    expect(screen.getByRole('img', { name: /Score 72 out of 100/ })).toBeTruthy()
  })

  it('records exactly one view for the placement it showed', async () => {
    const fetchMock = mockFetch([placement])
    render(<SponsoredSlot />)
    await screen.findByText('Acme MCP')
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0][0]).toBe(`/api/placements/${placement.id}`)
    expect((posts[0][1]?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('asks for the category slot when given a category', async () => {
    const fetchMock = mockFetch([])
    render(<SponsoredSlot category="data" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/placements?category=data'))
  })
})
