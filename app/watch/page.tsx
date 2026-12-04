import type { Metadata } from 'next'
import Link from 'next/link'
import WaitlistForm from '@/components/WaitlistForm'
import { SITE_URL } from '@/lib/constants'

export const metadata: Metadata = {
  title: 'Watch: alerts for the MCP servers you run',
  description:
    'Get an alert when an MCP server your team runs gets a security advisory, loses its maintainer, or drops in score. Early access waitlist.',
  alternates: { canonical: `${SITE_URL}/watch` },
}

const ALERTS = [
  {
    title: 'A new advisory',
    body: 'A CVE or GitHub advisory is published against a server in your stack, with the fixed version when there is one.',
  },
  {
    title: 'A server goes quiet',
    body: 'The repository is archived, or stops receiving commits and releases.',
  },
  {
    title: 'A score drops',
    body: 'Security, maintenance or compatibility falls, and the alert says which check changed.',
  },
  {
    title: 'The tools change',
    body: 'A server adds, removes or redefines tools between versions, so nothing your agents call changes unseen.',
  },
]

export default function WatchPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <div className="font-mono text-[10.5px] tracking-[0.1em] uppercase text-text-muted mb-2">
        Early access · not built yet
      </div>
      <h1 className="text-3xl font-semibold tracking-tight text-text-primary">
        Know when an MCP server you run becomes a risk
      </h1>
      <p className="mt-3 text-base text-text-muted leading-relaxed">
        MCPpedia already scans the catalog every day. Watch would point that at your own stack:
        tell it which servers your team runs, and it emails or messages you when one of them
        changes for the worse.
      </p>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
        {ALERTS.map(a => (
          <div key={a.title} className="rounded-lg border border-border bg-bg-secondary p-4">
            <h2 className="text-sm font-semibold text-text-primary">{a.title}</h2>
            <p className="mt-1 text-[13px] text-text-muted leading-relaxed">{a.body}</p>
          </div>
        ))}
      </div>

      <section className="mt-8 text-sm text-text-primary leading-relaxed space-y-2">
        <h2 className="text-lg font-semibold">Planned pricing</h2>
        <p>
          Free for one person watching up to five servers. <strong>$19 a month</strong> for a team:
          unlimited servers, Slack and webhook delivery, and a weekly report on the whole stack.
        </p>
        <p className="text-text-muted">
          The catalog, scores, API and <Link href="/mcp" className="text-accent hover:underline">MCP server</Link> stay
          free, and no score can be bought. Watch is one of the ways MCPpedia would pay for itself.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-text-primary mb-1">Join the waitlist</h2>
        <p className="text-sm text-text-muted mb-3">
          We&apos;ll build this if enough teams want it. Tell us what you run and it shapes what ships first.
        </p>
        <WaitlistForm product="watch" />
      </section>
    </div>
  )
}
