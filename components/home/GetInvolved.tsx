import Link from 'next/link'
import { Icon } from './helpers'

const MCPPEDIA_SERVER_PATH = '/s/mcp-server-mcppedia'

/**
 * Two asks, one per audience. Agent users get the catalog inside their client;
 * maintainers get a reason to link back. Both used to be reachable only from
 * the nav or a server page.
 */
export default function GetInvolved() {
  return (
    <section style={{ padding: 'var(--section-pad) 0', borderTop: '1px solid var(--border-muted)' }}>
      <div
        className="max-w-[1200px] mx-auto px-4 md:px-6 grid grid-cols-1 md:grid-cols-2"
        style={{ gap: 'var(--grid-gap)' }}
      >
        <div
          className="rounded-lg flex flex-col"
          style={{
            padding: 'calc(var(--card-pad) + 4px)',
            background: 'var(--hero-gradient)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="font-mono text-[10.5px] tracking-[0.1em] uppercase text-text-muted mb-1">
            For agent users
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Ask your assistant instead of searching here
          </h2>
          <p className="mt-1.5 text-[13.5px] text-text-muted leading-relaxed">
            Add the MCPpedia server to Claude, Cursor or any MCP client, then ask it to find,
            compare and security-check servers for you.
          </p>
          <div className="pt-5 flex gap-3 mt-auto">
            <Link
              href={MCPPEDIA_SERVER_PATH}
              className="px-4 py-2 text-sm rounded-md bg-accent text-accent-fg hover:bg-accent-hover transition-colors inline-flex items-center gap-1.5"
            >
              Install the MCPpedia server <Icon name="chevronR" size={12} />
            </Link>
          </div>
        </div>

        <div
          className="rounded-lg bg-bg flex flex-col"
          style={{ padding: 'calc(var(--card-pad) + 4px)', border: '1px solid var(--border)' }}
        >
          <div className="font-mono text-[10.5px] tracking-[0.1em] uppercase text-text-muted mb-1">
            For maintainers
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Building an MCP server?
          </h2>
          <p className="mt-1.5 text-[13.5px] text-text-muted leading-relaxed">
            Get it listed, see exactly what its score is made of, and put a live score badge in
            your README.
          </p>
          <div className="pt-5 flex flex-wrap gap-3 mt-auto">
            <Link
              href="/submit"
              className="px-4 py-2 text-sm rounded-md border border-border text-text-primary hover:bg-bg-tertiary transition-colors"
            >
              Submit a server
            </Link>
            <Link
              href="/badge"
              className="px-4 py-2 text-sm rounded-md border border-border text-text-primary hover:bg-bg-tertiary transition-colors"
            >
              Get a score badge
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
