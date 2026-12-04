import type { Metadata } from 'next'
import Link from 'next/link'
import WaitlistForm from '@/components/WaitlistForm'
import { SITE_URL } from '@/lib/constants'

export const metadata: Metadata = {
  title: 'Sponsor',
  description:
    'Put your MCP server or developer product in front of people choosing MCP servers. Labeled placements and newsletter sponsorship. Scores are never for sale.',
  alternates: { canonical: `${SITE_URL}/sponsor` },
}

const FORMATS = [
  {
    title: 'Featured server',
    body: 'Your server in a slot marked “Sponsored” on the homepage and at the top of its category, next to its real score.',
  },
  {
    title: 'Newsletter sponsor',
    body: 'One sponsor per issue of MCP Security Weekly: a short note and a link above the week’s advisories.',
  },
  {
    title: 'Site sponsor',
    body: 'Your name and link on the About page and in the footer, for companies that want to back an independent catalog.',
  },
]

const RULES = [
  'Every placement is marked “Sponsored”. Nothing paid is ever shown as an editorial pick.',
  'Scores are computed by the public algorithm and cannot be bought, raised or hidden.',
  'Ranked lists keep their order. A sponsored slot sits beside a list, not inside it.',
  'We turn down servers with an unpatched critical or high advisory, and end a placement if one appears.',
]

export default function SponsorPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-semibold tracking-tight text-text-primary">Sponsor MCPpedia</h1>
      <p className="mt-3 text-base text-text-muted leading-relaxed">
        People come to MCPpedia at the moment they are choosing an MCP server: comparing options,
        checking security, copying an install config. If you build a server or a tool for the people
        who run them, this is where they decide.
      </p>

      <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
        {FORMATS.map(f => (
          <div key={f.title} className="rounded-lg border border-border bg-bg-secondary p-4">
            <h2 className="text-sm font-semibold text-text-primary">{f.title}</h2>
            <p className="mt-1 text-[13px] text-text-muted leading-relaxed">{f.body}</p>
          </div>
        ))}
      </div>

      <section className="mt-8 text-sm leading-relaxed">
        <h2 className="text-lg font-semibold text-text-primary mb-2">What sponsorship does not buy</h2>
        <ul className="list-disc pl-5 space-y-1.5 text-text-muted">
          {RULES.map(r => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mt-3 text-text-muted">
          MCPpedia shows no display ads and takes no affiliate fees.{' '}
          <Link href="/methodology#no-manual-overrides" className="text-accent hover:underline">
            How scores stay independent
          </Link>
          .
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-lg font-semibold text-text-primary mb-1">Get in touch</h2>
        <p className="text-sm text-text-muted mb-3">
          Tell us what you&apos;d like to sponsor and we&apos;ll reply with availability and rates.
        </p>
        <WaitlistForm
          product="sponsor"
          noteLabel="Your company, and what you'd like to sponsor"
          buttonLabel="Send inquiry"
          successTitle="Thanks, we have your inquiry."
          successBody="We'll reply by email with availability and rates."
        />
      </section>
    </div>
  )
}
