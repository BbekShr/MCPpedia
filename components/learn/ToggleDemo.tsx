'use client'

import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '@/components/ui/icons'

interface Scenario {
  id: string
  chip: string
  icon: IconName
  ask: string
  /** What the assistant says when it has no way to reach the thing. */
  without: string
  server: string
  /** What the tool call looks like to the user, in plain words. */
  action: string
  tool: string
  answer: string
}

const SCENARIOS: Scenario[] = [
  {
    id: 'files',
    chip: 'My files',
    icon: 'file',
    ask: 'What is still on my Lisbon trip to-do list? The notes are somewhere in Documents.',
    without:
      'I can’t open files on your computer. If you paste the notes here, I’ll pull out what’s left to do.',
    server: 'Filesystem',
    action: 'Searched Documents for “lisbon”, then read lisbon-notes.md',
    tool: 'search_files → read_text_file',
    answer:
      'Found it in Documents/Travel/lisbon-notes.md. Three things are still unchecked: book the airport transfer, renew travel insurance, and reserve dinner for the 14th.',
  },
  {
    id: 'calendar',
    chip: 'My calendar',
    icon: 'calendar',
    ask: 'Am I free Thursday afternoon?',
    without:
      'I don’t have access to your calendar. Tell me what’s on it for Thursday and I’ll help you plan around it.',
    server: 'Calendar',
    action: 'Looked up Thursday’s events',
    tool: 'list_events',
    answer:
      'Mostly. You have one thing: the dentist from 2:00 to 2:45. After that you’re free until Friday morning.',
  },
  {
    id: 'github',
    chip: 'My code',
    icon: 'gitBranch',
    ask: 'Were any bugs reported on my project this week?',
    without:
      'I can’t see your repository. If you copy the issue list in here, I’ll summarize it for you.',
    server: 'GitHub',
    action: 'Listed issues opened since Monday',
    tool: 'list_issues',
    answer:
      'Four new issues, two of them bugs: #212, a login loop on Safari, and #215, CSV export dropping the last row. Want a first-pass fix for either?',
  },
]

/**
 * The "ports" hanging off the window's edges: the things an assistant could be
 * plugged into. Dark until the switch is on. The first three line up with the
 * three scenarios, so the one in use can be picked out.
 */
const PORTS: { icon: IconName; side: 'left' | 'right'; top: string }[] = [
  { icon: 'file', side: 'left', top: '24%' },
  { icon: 'calendar', side: 'left', top: '50%' },
  { icon: 'gitBranch', side: 'left', top: '76%' },
  { icon: 'message', side: 'right', top: '24%' },
  { icon: 'database', side: 'right', top: '50%' },
  { icon: 'globe', side: 'right', top: '76%' },
]

/** 0 = nothing yet, 1 = thinking, 2 = tool call shown, 3 = answer shown. */
type Phase = 0 | 1 | 2 | 3

/**
 * The hero's one job: let the reader feel the difference before reading a word
 * about it. Same assistant, same question, one switch.
 */
export default function ToggleDemo() {
  const [index, setIndex] = useState(0)
  const [on, setOn] = useState(false)
  const [phase, setPhase] = useState<Phase>(3)
  const [touched, setTouched] = useState(false)
  const timers = useRef<number[]>([])

  const clearTimers = () => {
    timers.current.forEach(t => window.clearTimeout(t))
    timers.current = []
  }
  useEffect(() => clearTimers, [])

  /** Replays the reply. Runs from event handlers, never from an effect. */
  function play(withMcp: boolean) {
    clearTimers()
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still) {
      setPhase(3)
      return
    }
    setPhase(1)
    if (withMcp) {
      timers.current.push(window.setTimeout(() => setPhase(2), 700))
      timers.current.push(window.setTimeout(() => setPhase(3), 1900))
    } else {
      timers.current.push(window.setTimeout(() => setPhase(3), 800))
    }
  }

  function flip() {
    const next = !on
    setOn(next)
    setTouched(true)
    play(next)
  }

  function pick(i: number) {
    if (i === index) return
    setIndex(i)
    play(on)
  }

  const s = SCENARIOS[index]

  return (
    <div className="w-full">
      <div className="relative mx-3 sm:mx-5">
      {PORTS.map((port, pi) => {
        const inUse = on && pi === index && phase >= 2
        return (
          <span
            key={port.icon}
            aria-hidden="true"
            className={`absolute z-10 -translate-y-1/2 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border-2 transition-all duration-300 ${
              port.side === 'left' ? '-left-[18px] sm:-left-5' : '-right-[18px] sm:-right-5'
            } ${
              on
                ? 'border-green bg-[#0d1f17] text-green'
                : 'border-border bg-bg-secondary text-text-muted opacity-60'
            } ${inUse ? 'scale-110' : ''}`}
            style={{
              top: port.top,
              transitionDelay: on ? `${pi * 55}ms` : '0ms',
              boxShadow: inUse
                ? '0 0 0 4px color-mix(in srgb, var(--green) 25%, transparent), 0 0 24px color-mix(in srgb, var(--green) 70%, transparent)'
                : on
                  ? '0 0 14px color-mix(in srgb, var(--green) 35%, transparent)'
                  : 'none',
            }}
          >
            <Icon name={on ? port.icon : 'lock'} size={16} />
          </span>
        )
      })}
      <div
        className="rounded-2xl border bg-bg overflow-hidden transition-[box-shadow,border-color] duration-500"
        style={{
          borderColor: on ? 'color-mix(in srgb, var(--green) 55%, var(--border))' : 'var(--border)',
          boxShadow: on
            ? '0 30px 90px -30px color-mix(in srgb, var(--green) 65%, transparent), 0 0 0 1px color-mix(in srgb, var(--green) 20%, transparent)'
            : '0 30px 90px -30px color-mix(in srgb, var(--accent) 45%, transparent)',
        }}
      >
        {/* Window bar, with the switch as the only control that matters */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-border bg-bg-secondary">
          <div className="flex items-center gap-2 text-xs text-text-muted min-w-0">
            <span className="flex gap-1.5" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-border" />
              <span className="w-2.5 h-2.5 rounded-full bg-border" />
              <span className="w-2.5 h-2.5 rounded-full bg-border" />
            </span>
            <span className="ml-1 truncate">Your AI assistant</span>
          </div>
          <div className="flex items-center gap-2.5">
            <span
              id="mcp-switch-label"
              className={`text-xs font-semibold ${on ? 'text-green' : 'text-text-muted'}`}
            >
              MCP {on ? 'on' : 'off'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-labelledby="mcp-switch-label"
              onClick={flip}
              className={`relative h-7 w-12 rounded-full border cursor-pointer ${
                on ? 'bg-green border-green' : 'bg-bg-tertiary border-border'
              } ${touched ? '' : 'lesson-nudge'}`}
            >
              <span
                className="absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-white transition-transform duration-200"
                style={{
                  transform: on ? 'translateX(20px)' : 'none',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
                }}
              />
            </button>
          </div>
        </div>

        {/* Conversation */}
        <div className="px-6 sm:px-8 py-5 space-y-3 min-h-[268px]" aria-live="polite">
          <div className="flex justify-end">
            <p className="m-0 max-w-[85%] rounded-2xl rounded-br-md bg-accent text-accent-fg px-3.5 py-2.5 text-sm leading-snug">
              {s.ask}
            </p>
          </div>

          {phase === 1 && (
            <div className="flex">
              <span className="lesson-typing inline-flex items-center gap-1 rounded-2xl rounded-bl-md bg-bg-tertiary px-3.5 py-3 text-text-muted">
                <span />
                <span />
                <span />
                <span className="sr-only">Thinking</span>
              </span>
            </div>
          )}

          {on && phase >= 2 && (
            <div
              key={`${s.id}-tool`}
              className="lesson-pop flex items-start gap-2.5 rounded-lg border border-green/30 bg-green/5 px-3 py-2.5"
            >
              <span className="mt-0.5 text-green shrink-0">
                <Icon name={phase === 2 ? 'plug' : 'check'} size={15} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] text-text-primary leading-snug">
                  <span className="font-semibold">{s.server}</span>
                  <span className="text-text-muted"> server · </span>
                  {s.action}
                </div>
                <div className="font-mono text-[11px] text-text-muted mt-0.5 truncate">{s.tool}</div>
              </div>
            </div>
          )}

          {phase === 3 && (
            <div key={`${s.id}-${on}`} className="lesson-pop flex">
              <p className="m-0 max-w-[90%] rounded-2xl rounded-bl-md bg-bg-tertiary text-text-primary px-3.5 py-2.5 text-sm leading-snug">
                {on ? s.answer : s.without}
              </p>
            </div>
          )}
        </div>

        {/* Question picker */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-border-muted bg-bg-secondary">
          <span className="text-[11px] text-text-muted mr-1">Try asking about</span>
          {SCENARIOS.map((sc, i) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => pick(i)}
              aria-pressed={i === index}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs cursor-pointer ${
                i === index
                  ? 'border-accent text-accent bg-accent-subtle font-medium'
                  : 'border-border text-text-muted hover:text-text-primary hover:border-text-muted bg-bg'
              }`}
            >
              <Icon name={sc.icon} size={12} />
              {sc.chip}
            </button>
          ))}
        </div>
      </div>
      </div>

      <p className="mt-4 text-center text-[13px] text-text-muted">
        {on
          ? 'Same assistant, same question. The only thing that changed is the connection.'
          : 'Flip the switch to connect it.'}
      </p>
    </div>
  )
}
