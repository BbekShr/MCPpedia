import { Icon, type IconName } from '@/components/ui/icons'

/**
 * Static pictures for the /get-started lesson. Drawn with the site's colour
 * tokens so they follow the light and dark themes, and server-rendered so the
 * labels are real text.
 */

/* ---------- Chapter 1: the model in a box ---------- */

const OUT_OF_REACH: { icon: IconName; label: string }[] = [
  { icon: 'file', label: 'Your files' },
  { icon: 'calendar', label: 'Your calendar' },
  { icon: 'database', label: 'Your company’s data' },
  { icon: 'globe', label: 'Anything that happened today' },
]

export function BoxedModelDiagram() {
  return (
    <figure className="mt-8 m-0 grid gap-4 sm:grid-cols-[minmax(0,5fr)_auto_minmax(0,6fr)] items-center rounded-xl border border-border bg-bg-secondary p-5 md:p-7">
      <div
        className="rounded-2xl border-2 border-dashed border-accent/50 bg-bg p-6 text-center"
        style={{ boxShadow: 'inset 0 0 40px var(--accent-subtle)' }}
      >
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-fg">
          <Icon name="cpu" size={28} />
        </span>
        <div className="mt-2.5 font-semibold text-text-primary">The AI model</div>
        <div className="text-[13px] text-text-muted leading-snug mt-1">
          Knows what it was trained on,
          <br />
          plus whatever you paste in.
        </div>
      </div>

      <div className="flex sm:flex-col items-center justify-center gap-1.5 text-text-muted" aria-hidden="true">
        <span className="h-px w-8 sm:h-8 sm:w-px bg-border" />
        <Icon name="lock" size={16} />
        <span className="h-px w-8 sm:h-8 sm:w-px bg-border" />
      </div>

      <div>
        <figcaption className="text-[11px] uppercase tracking-[0.08em] text-text-muted mb-2.5">
          Out of reach
        </figcaption>
        <ul className="m-0 p-0 list-none grid gap-2">
          {OUT_OF_REACH.map(item => (
            <li
              key={item.label}
              className="flex items-center gap-2.5 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-muted"
            >
              <Icon name={item.icon} size={15} />
              <span className="flex-1 line-through decoration-border">{item.label}</span>
              <Icon name="lock" size={13} />
            </li>
          ))}
        </ul>
      </div>
    </figure>
  )
}

/* ---------- Chapter 2: many custom connections vs. one standard ---------- */

const APPS = ['Claude', 'ChatGPT', 'Cursor']
const THINGS = ['Files', 'GitHub', 'Slack', 'Database']
const APP_Y = [42, 100, 158]
const THING_Y = [22, 74, 126, 178]

function Pill({ x, y, label, align }: { x: number; y: number; label: string; align: 'l' | 'r' }) {
  const w = 76
  const left = align === 'l' ? x : x - w
  return (
    <g>
      <rect x={left} y={y - 13} width={w} height={26} rx={7} fill="var(--bg)" stroke="var(--border)" />
      <text
        x={left + w / 2}
        y={y + 4}
        textAnchor="middle"
        fontSize="11.5"
        fontWeight={500}
        fill="var(--text)"
        fontFamily="var(--font-sans)"
      >
        {label}
      </text>
    </g>
  )
}

function Tangle() {
  return (
    <svg viewBox="0 0 320 200" className="w-full h-auto" role="img" aria-label="Three AI apps each wired separately to four tools: twelve custom connections.">
      {APP_Y.flatMap(ay =>
        THING_Y.map(ty => (
          <path
            key={`${ay}-${ty}`}
            d={`M80 ${ay} C 150 ${ay}, 170 ${ty}, 240 ${ty}`}
            fill="none"
            stroke="var(--red)"
            strokeOpacity={0.55}
            strokeWidth={1.4}
          />
        )),
      )}
      {APPS.map((a, i) => <Pill key={a} x={4} y={APP_Y[i]} label={a} align="l" />)}
      {THINGS.map((t, i) => <Pill key={t} x={316} y={THING_Y[i]} label={t} align="r" />)}
    </svg>
  )
}

function Hub() {
  return (
    <svg viewBox="0 0 320 200" className="w-full h-auto" role="img" aria-label="The same three apps and four tools, each connected once to MCP in the middle: seven connections.">
      {[
        ...APP_Y.map(ay => `M80 ${ay} C 118 ${ay}, 122 100, 160 100`),
        ...THING_Y.map(ty => `M160 100 C 198 100, 202 ${ty}, 240 ${ty}`),
      ].map(d => (
        <g key={d} fill="none" stroke="var(--accent)" strokeLinecap="round">
          <path d={d} strokeWidth={7} strokeOpacity={0.14} />
          <path d={d} strokeWidth={2.25} />
        </g>
      ))}
      <rect x={124} y={74} width={72} height={52} rx={16} fill="var(--accent)" fillOpacity={0.18} />
      {APPS.map((a, i) => <Pill key={a} x={4} y={APP_Y[i]} label={a} align="l" />)}
      {THINGS.map((t, i) => <Pill key={t} x={316} y={THING_Y[i]} label={t} align="r" />)}
      <rect x={132} y={82} width={56} height={36} rx={10} fill="var(--accent)" />
      <text x={160} y={105} textAnchor="middle" fontSize="13" fontWeight={700} fill="var(--accent-fg)" fontFamily="var(--font-sans)">
        MCP
      </text>
    </svg>
  )
}

export function AdapterDiagram() {
  return (
    <div className="mt-8 grid gap-4 md:grid-cols-2">
      <figure className="m-0 rounded-xl border border-border bg-bg-secondary p-4 md:p-5">
        <figcaption className="mb-3">
          <div className="text-[11px] uppercase tracking-[0.08em] text-red font-semibold">Before</div>
          <div className="text-sm text-text-primary font-medium mt-0.5">
            Every app needed its own connection to every tool
          </div>
        </figcaption>
        <Tangle />
        <p className="m-0 mt-3 text-[13px] text-text-muted">3 apps × 4 tools = 12 things to build and keep working.</p>
      </figure>
      <figure className="m-0 rounded-xl border border-accent/30 bg-accent-subtle p-4 md:p-5">
        <figcaption className="mb-3">
          <div className="text-[11px] uppercase tracking-[0.08em] text-accent font-semibold">With MCP</div>
          <div className="text-sm text-text-primary font-medium mt-0.5">
            Everyone speaks one language, once
          </div>
        </figcaption>
        <Hub />
        <p className="m-0 mt-3 text-[13px] text-text-muted">3 apps + 4 tools = 7. Add a tool and every app can use it.</p>
      </figure>
    </div>
  )
}

/* ---------- Chapter 3: the three pieces ---------- */

const PIECES: { icon: IconName; name: string; docs: string; what: string; eg: string }[] = [
  {
    icon: 'message',
    name: 'The AI app',
    docs: 'The docs call it the host',
    what: 'The program you chat in. It holds the conversation, talks to the model and decides what the model is allowed to do.',
    eg: 'Claude Desktop, ChatGPT, Cursor, VS Code, Claude Code',
  },
  {
    icon: 'server',
    name: 'The MCP server',
    docs: 'Always just “server”',
    what: 'A small program that knows how to work with one thing and offers that as a list of tools. This is the part you install.',
    eg: 'A GitHub server, a Filesystem server, a Notion server',
  },
  {
    icon: 'database',
    name: 'The real thing',
    docs: 'A service, an API, your disk',
    what: 'Wherever the data actually lives or the action actually happens. The server reaches it with your login or your permissions.',
    eg: 'GitHub.com, the files on your laptop, your Notion workspace',
  },
]

export function PiecesDiagram() {
  return (
    <ol className="mt-8 m-0 p-0 list-none grid gap-3 md:grid-cols-3 md:gap-0">
      {PIECES.map((p, i) => (
        <li key={p.name} className="relative flex">
          <div
            className={`flex-1 rounded-xl border bg-bg p-5 md:mx-2 ${
              i === 1 ? 'border-accent' : 'border-border'
            }`}
            style={i === 1 ? { boxShadow: '0 0 0 3px var(--accent-subtle)' } : undefined}
          >
            <span
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${
                i === 1 ? 'bg-accent text-accent-fg' : 'bg-bg-tertiary text-text-primary'
              }`}
            >
              <Icon name={p.icon} size={21} />
            </span>
            {i === 1 && (
              <span className="float-right rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-semibold text-accent-fg">
                You install this
              </span>
            )}
            <h3 className="m-0 mt-3 text-lg font-semibold text-text-primary">{p.name}</h3>
            <div className="text-xs text-text-muted mt-0.5">{p.docs}</div>
            <p className="m-0 mt-3 text-sm leading-relaxed text-text-primary">{p.what}</p>
            <p className="m-0 mt-3 text-[13px] leading-snug text-text-muted">
              <span className="font-medium">For example: </span>
              {p.eg}
            </p>
          </div>
          {i < PIECES.length - 1 && (
            <span
              aria-hidden="true"
              className="hidden md:flex absolute -right-2.5 top-9 z-10 h-5 w-5 items-center justify-center rounded-full border border-border bg-bg text-text-muted"
            >
              <Icon name="chevronR" size={12} />
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}

/* ---------- Chapter 5: what a server can offer ---------- */

const OFFERS: {
  icon: IconName
  name: string
  tagline: string
  who: string
  what: string
  example: string
  color: string
}[] = [
  {
    icon: 'wrench',
    name: 'Tools',
    tagline: 'Things the AI can do',
    who: 'The model chooses when',
    what: 'Actions with inputs and a result: search, create, send, update, run. This is what most servers offer and what most people mean by “MCP”.',
    example: 'create_issue, search_files, send_message',
    color: 'var(--accent)',
  },
  {
    icon: 'book',
    name: 'Resources',
    tagline: 'Things the AI can read',
    who: 'The app chooses what to attach',
    what: 'Reference material the server can hand over as context: a file, a database schema, a page of documentation. Reading only, no side effects.',
    example: 'A project README, a table’s columns, today’s log file',
    color: 'var(--cat-maintenance)',
  },
  {
    icon: 'message',
    name: 'Prompts',
    tagline: 'Shortcuts you can pick',
    who: 'You choose, usually from a menu',
    what: 'Ready-made instructions written by the server’s author, so you do not have to work out the perfect wording. Often shown as slash commands.',
    example: '/review-pull-request, /summarize-thread',
    color: 'var(--cat-compatibility)',
  },
]

export function OffersDiagram() {
  return (
    <div className="mt-8 grid gap-3 md:grid-cols-3">
      {OFFERS.map(o => (
        <div
          key={o.name}
          className="rounded-xl border border-border bg-bg p-5"
          style={{
            borderTop: `4px solid ${o.color}`,
            backgroundImage: `linear-gradient(180deg, color-mix(in srgb, ${o.color} 9%, transparent), transparent 110px)`,
          }}
        >
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl"
              style={{ background: o.color, color: 'var(--bg)' }}
            >
              <Icon name={o.icon} size={21} />
            </span>
            <h3 className="m-0 text-2xl font-bold tracking-tight text-text-primary">{o.name}</h3>
          </div>
          <div className="mt-3 text-sm font-medium text-text-primary">{o.tagline}</div>
          <div
            className="mt-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{ color: o.color, background: `color-mix(in srgb, ${o.color} 12%, transparent)` }}
          >
            {o.who}
          </div>
          <p className="m-0 mt-3 text-sm leading-relaxed text-text-muted">{o.what}</p>
          <p className="m-0 mt-3 font-mono text-[11.5px] leading-snug text-text-muted">{o.example}</p>
        </div>
      ))}
    </div>
  )
}

/* ---------- Chapter 6: where servers live ---------- */

const PLACES: {
  icon: IconName
  name: string
  jargon: string
  rows: [string, string][]
}[] = [
  {
    icon: 'laptop',
    name: 'Local',
    jargon: 'Runs on your computer. The docs say “stdio”.',
    rows: [
      ['How you add it', 'Paste a short config, or one command'],
      ['What you need', 'Usually Node.js or Python installed'],
      ['Signing in', 'An API key in the config, if the service needs one'],
      ['Best for', 'Your own files, local databases, developer tools'],
      ['Keep in mind', 'It is a program running as you, with your access'],
    ],
  },
  {
    icon: 'cloud',
    name: 'Remote',
    jargon: 'Runs on the company’s computers. The docs say “Streamable HTTP”.',
    rows: [
      ['How you add it', 'Paste a URL, or click Connect in your app'],
      ['What you need', 'Nothing installed'],
      ['Signing in', 'A normal sign-in page in your browser'],
      ['Best for', 'Online services: Notion, Linear, Sentry, Stripe'],
      ['Keep in mind', 'Your requests pass through their server'],
    ],
  },
]

export function PlacesDiagram() {
  return (
    <div className="mt-8 grid gap-3 md:grid-cols-2">
      {PLACES.map(p => (
        <div key={p.name} className="rounded-xl border border-border bg-bg overflow-hidden">
          <div className="flex items-center gap-3 px-5 py-4 bg-bg-secondary border-b border-border">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-bg border border-border text-accent">
              <Icon name={p.icon} size={19} />
            </span>
            <div>
              <h3 className="m-0 text-lg font-semibold text-text-primary leading-tight">{p.name}</h3>
              <div className="text-[13px] text-text-muted leading-snug">{p.jargon}</div>
            </div>
          </div>
          <dl className="m-0 px-5 py-2">
            {p.rows.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 py-2.5 border-b border-border-muted last:border-b-0">
                <dt className="text-[13px] text-text-muted">{k}</dt>
                <dd className="m-0 text-sm text-text-primary leading-snug">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  )
}
