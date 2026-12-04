'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import { Icon, type IconName } from '@/components/ui/icons'

/** The four things in the picture, left to right. */
const NODES: { label: string; sub: string; icon: IconName }[] = [
  { label: 'You', sub: 'ask in plain words', icon: 'user' },
  { label: 'AI app', sub: 'with the model inside', icon: 'message' },
  { label: 'MCP server', sub: 'Filesystem', icon: 'server' },
  { label: 'Your files', sub: 'the real thing', icon: 'file' },
]

type Wire = { between: 0 | 1 | 2; dir: 'fwd' | 'back' }

interface Step {
  title: string
  body: string
  /** Indexes into NODES that are doing something in this step. */
  nodes: number[]
  wires: Wire[]
  /** The message that moves across the picture: which nodes, and what it is. */
  travel?: { from: number; to: number; label: string; round?: boolean }
  peekLabel: string
  peek: string
  /** Rendered as a permission prompt rather than as code. */
  dialog?: boolean
}

const STEPS: Step[] = [
  {
    title: 'The app asks the server what it can do',
    body: 'Before you type anything, your AI app connects to each server you have installed and asks for its list of tools. Every tool comes with a name, a plain-English description and the inputs it needs. This list is the menu the model orders from.',
    nodes: [1, 2],
    wires: [{ between: 1, dir: 'fwd' }],
    travel: { from: 1, to: 2, label: 'tools/list', round: true },
    peekLabel: 'The app sends tools/list, the server replies',
    peek: `{
  "tools": [
    {
      "name": "search_files",
      "description": "Recursively search for files matching a pattern",
      "inputSchema": { "path": "string", "pattern": "string" }
    },
    {
      "name": "read_text_file",
      "description": "Read the complete contents of a file as text",
      "inputSchema": { "path": "string" }
    }
    …and a dozen more
  ]
}`,
  },
  {
    title: 'You ask a normal question',
    body: 'No commands, no special syntax. You do not name a server or a tool. You say what you want, the same way you would without MCP.',
    nodes: [0, 1],
    wires: [{ between: 0, dir: 'fwd' }],
    travel: { from: 0, to: 1, label: 'your question' },
    peekLabel: 'What you type',
    peek: 'What is still on my Lisbon trip to-do list?\nThe notes are somewhere in Documents.',
  },
  {
    title: 'The model decides a tool would help',
    body: 'The model reads your question next to the menu of tools and works out that it needs to search your files. It cannot run anything itself. All it can do is write down which tool it wants and with what inputs, and hand that note to the app.',
    nodes: [1],
    wires: [],
    peekLabel: 'The note the model hands to the app',
    peek: `use tool:   search_files
with:       path     "/Users/you/Documents"
            pattern  "lisbon"`,
  },
  {
    title: 'The app checks with you',
    body: 'The app shows you what is about to happen and waits. You can allow it once, allow it every time, or say no. This pause is your control point, and it is the app that enforces it, not the server.',
    nodes: [0, 1],
    wires: [{ between: 0, dir: 'back' }],
    travel: { from: 1, to: 0, label: 'allow this?' },
    peekLabel: 'What you see',
    peek: 'Allow Filesystem to run search_files?',
    dialog: true,
  },
  {
    title: 'The server does the actual work',
    body: 'Now the app sends the request across. The server is an ordinary program: it runs the search on your disk, the same as if you had done it yourself. For a server like GitHub or Slack, this is the moment it calls that company’s API.',
    nodes: [1, 2, 3],
    wires: [
      { between: 1, dir: 'fwd' },
      { between: 2, dir: 'fwd' },
    ],
    travel: { from: 1, to: 3, label: 'tools/call' },
    peekLabel: 'The app sends tools/call',
    peek: `{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "search_files",
    "arguments": {
      "path": "/Users/you/Documents",
      "pattern": "lisbon"
    }
  }
}`,
  },
  {
    title: 'The result travels back',
    body: 'The server packages whatever it found as plain content and returns it. The app drops that into the conversation where the model can read it. Nothing has been shown to you yet.',
    nodes: [1, 2, 3],
    wires: [
      { between: 2, dir: 'back' },
      { between: 1, dir: 'back' },
    ],
    travel: { from: 3, to: 1, label: 'result' },
    peekLabel: 'The server replies',
    peek: `{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "resultType": "complete",
    "content": [
      {
        "type": "text",
        "text": "/Users/you/Documents/Travel/lisbon-notes.md"
      }
    ]
  }
}`,
  },
  {
    title: 'The model answers, or goes around again',
    body: 'With the result in hand, the model either answers you or asks for another tool. Here it needs one more lap to read the file it just found. A single question often takes several laps, and you only see the final answer.',
    nodes: [0, 1],
    wires: [{ between: 0, dir: 'back' }],
    travel: { from: 1, to: 0, label: 'the answer' },
    peekLabel: 'What you read',
    peek: 'Found it in Documents/Travel/lisbon-notes.md.\nThree things are still unchecked: book the airport transfer,\nrenew travel insurance, and reserve dinner for the 14th.',
  },
]

const AUTOPLAY_MS = 3200

export default function RequestWalkthrough() {
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!playing) return
    const t = window.setInterval(() => {
      setI(prev => {
        if (prev >= STEPS.length - 1) {
          setPlaying(false)
          return prev
        }
        return prev + 1
      })
    }, AUTOPLAY_MS)
    return () => window.clearInterval(t)
  }, [playing])

  function go(next: number) {
    setPlaying(false)
    setI(Math.min(STEPS.length - 1, Math.max(0, next)))
  }

  function togglePlay() {
    if (playing) {
      setPlaying(false)
      return
    }
    if (i >= STEPS.length - 1) setI(0)
    setPlaying(true)
  }

  const step = STEPS[i]
  const wireFor = (between: number) => step.wires.find(w => w.between === between)

  return (
    <div className="mt-8 rounded-xl border border-border bg-bg overflow-hidden">
      {/* The picture. Always dark, so it reads as a stage in either theme. */}
      <div data-theme="dark" className="lesson-stage px-3 sm:px-6 pt-5 pb-6 border-b border-border">
        <div className="relative max-w-[720px] mx-auto pt-10">
          <div className="flex items-start justify-between">
            {NODES.map((n, idx) => {
              const active = step.nodes.includes(idx)
              const wire = idx < NODES.length - 1 ? wireFor(idx) : undefined
              const lands = step.travel?.to === idx
              const thinks = !step.travel && active
              return (
                <div key={n.label} className="contents">
                  <div className="relative z-10 w-[68px] sm:w-24 shrink-0 text-center">
                    <div
                      key={lands || thinks ? `on-${i}` : 'idle'}
                      className={`mx-auto mb-2 flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl border-2 transition-colors duration-300 ${
                        active
                          ? 'border-accent bg-[#0c2233] text-accent'
                          : 'border-border bg-[#0f1520] text-text-muted'
                      } ${lands ? 'lesson-arrive' : ''} ${thinks ? 'lesson-nudge' : ''}`}
                    >
                      <Icon name={n.icon} size={22} />
                    </div>
                    <div
                      className={`text-xs font-semibold leading-tight ${
                        active ? 'text-text-primary' : 'text-text-muted'
                      }`}
                    >
                      {n.label}
                    </div>
                    <div className="hidden sm:block text-[11px] text-text-muted leading-tight mt-0.5">
                      {n.sub}
                    </div>
                  </div>
                  {idx < NODES.length - 1 && (
                    <div className="flex-1 min-w-3 pt-6 sm:pt-7" aria-hidden="true">
                      <div
                        className="lesson-wire"
                        data-active={wire ? 'true' : 'false'}
                        data-dir={wire?.dir}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* The travelling message. The track's ends sit on the centres of the
              first and last node, so node k is at k/3 of its width. */}
          {step.travel && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-[34px] right-[34px] sm:left-12 sm:right-12"
            >
              <div
                key={i}
                data-round={step.travel.round ? 'true' : 'false'}
                className="lesson-packet absolute top-0 -translate-x-1/2 flex flex-col items-center"
                style={
                  {
                    '--from': `${(step.travel.from / (NODES.length - 1)) * 100}%`,
                    '--to': `${(step.travel.to / (NODES.length - 1)) * 100}%`,
                  } as CSSProperties
                }
              >
                <span
                  className="whitespace-nowrap rounded-full bg-accent px-2.5 py-1 font-mono text-[10px] sm:text-[11px] font-semibold text-accent-fg"
                  style={{ boxShadow: '0 0 18px color-mix(in srgb, var(--accent) 60%, transparent)' }}
                >
                  {step.travel.label}
                </span>
                <span className="h-9 sm:h-[39px] w-px bg-accent/50" />
                <span
                  className="h-2.5 w-2.5 rounded-full bg-accent"
                  style={{ boxShadow: '0 0 12px 2px var(--accent)' }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid md:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
        {/* Steps */}
        <ol className="m-0 p-2 list-none border-b md:border-b-0 md:border-r border-border flex md:block gap-1 overflow-x-auto lesson-chips">
          {STEPS.map((s, idx) => {
            const on = idx === i
            return (
              <li key={s.title} className="shrink-0 md:shrink">
                <button
                  type="button"
                  onClick={() => go(idx)}
                  aria-current={on ? 'step' : undefined}
                  className={`w-full flex items-start gap-2.5 rounded-md px-2.5 py-2 text-left cursor-pointer ${
                    on ? 'bg-accent-subtle' : 'hover:bg-bg-secondary'
                  }`}
                >
                  <span
                    className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${
                      on
                        ? 'bg-accent text-accent-fg'
                        : idx < i
                          ? 'bg-green/15 text-green'
                          : 'bg-bg-tertiary text-text-muted'
                    }`}
                  >
                    {idx < i ? <Icon name="check" size={11} /> : idx + 1}
                  </span>
                  <span
                    className={`hidden md:block text-[13px] leading-snug ${
                      on ? 'text-text-primary font-medium' : 'text-text-muted'
                    }`}
                  >
                    {s.title}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>

        {/* Detail. Every step is in the DOM so the lesson reads without JS;
            only the current one is shown. */}
        <div className="p-5 md:p-6 min-w-0">
          {STEPS.map((s, idx) => (
            <div key={s.title} hidden={idx !== i}>
              <div className="text-xs text-text-muted mb-1.5 tabular-nums">
                Step {idx + 1} of {STEPS.length}
              </div>
              <h3 className="text-lg md:text-xl font-semibold text-text-primary leading-snug mb-2">
                {s.title}
              </h3>
              <p className="text-[15px] leading-relaxed text-text-muted m-0 max-w-[560px]">{s.body}</p>

              <div className="mt-5">
                <div className="text-[11px] uppercase tracking-[0.08em] text-text-muted mb-1.5">
                  {s.peekLabel}
                </div>
                {s.dialog ? (
                  <div className="max-w-[360px] rounded-lg border border-border bg-bg-secondary p-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-text-primary">
                      <Icon name="shield" size={15} style={{ color: 'var(--accent)' }} />
                      {s.peek}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-text-muted">
                      path: /Users/you/Documents · pattern: lisbon
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className="rounded-md bg-accent text-accent-fg px-2.5 py-1 font-medium">
                        Allow once
                      </span>
                      <span className="rounded-md border border-border px-2.5 py-1 text-text-primary">
                        Always allow
                      </span>
                      <span className="rounded-md border border-border px-2.5 py-1 text-text-primary">
                        Deny
                      </span>
                    </div>
                  </div>
                ) : (
                  <pre className="m-0 rounded-lg border border-border bg-code-bg p-3.5 overflow-x-auto font-mono text-[12px] leading-relaxed text-text-primary max-h-[260px]">
                    <code>{s.peek}</code>
                  </pre>
                )}
              </div>
            </div>
          ))}

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => go(i - 1)}
              disabled={i === 0}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-text-primary hover:bg-bg-tertiary disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => go(i + 1)}
              disabled={i === STEPS.length - 1}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next step
              <Icon name="arrowRight" size={14} />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-text-muted hover:text-text-primary cursor-pointer"
            >
              <Icon name={playing ? 'x' : i === STEPS.length - 1 ? 'rotate' : 'play'} size={13} />
              {playing ? 'Stop' : i === STEPS.length - 1 ? 'Replay' : 'Play it through'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
