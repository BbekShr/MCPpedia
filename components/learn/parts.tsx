import type { ReactNode } from 'react'
import CopyTextButton from '@/components/CopyTextButton'
import { Icon, type IconName } from '@/components/ui/icons'

/**
 * Static building blocks for the /get-started lesson. All server components:
 * the lesson's words must be in the HTML, so only the genuinely interactive
 * pieces (the switch demo, the request walkthrough, the install tabs, the
 * quiz, the chapter rail) are client islands.
 */

export function Chapter({
  id,
  n,
  kicker,
  title,
  children,
}: {
  id: string
  n: number
  /** The plain-language question this chapter answers. */
  kicker: string
  title: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="lesson-anchor relative py-14 md:py-20 border-t border-border-muted first:border-t-0"
    >
      <span
        aria-hidden="true"
        className="lesson-numeral hidden md:block absolute right-0 top-14 pointer-events-none"
      >
        {String(n).padStart(2, '0')}
      </span>
      <div className="relative flex items-center gap-3 mb-3">
        <span className="font-mono text-xs font-semibold text-accent tabular-nums">
          {String(n).padStart(2, '0')}
        </span>
        <span className="h-px w-8 bg-border" aria-hidden="true" />
        <span className="text-xs uppercase tracking-[0.08em] text-text-muted">{kicker}</span>
      </div>
      <h2
        id={`${id}-title`}
        className="relative text-[30px] md:text-[44px] font-extrabold tracking-[-0.03em] leading-[1.06] text-text-primary mb-7 max-w-[620px] text-balance"
      >
        {title}
      </h2>
      <div className="lesson-prose relative text-text-primary">{children}</div>
    </section>
  )
}

/** The one sentence to remember from a chapter. */
export function KeyIdea({ children }: { children: ReactNode }) {
  return (
    <div className="mt-10 max-w-[680px] border-l-4 border-accent bg-accent-subtle rounded-r-xl pl-5 pr-5 py-4">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-accent mb-1">
        <Icon name="zap" size={12} />
        Remember this
      </div>
      <p className="text-[17px] md:text-lg font-medium leading-snug text-text-primary m-0">{children}</p>
    </div>
  )
}

export function Note({
  icon = 'info',
  tone = 'muted',
  title,
  children,
}: {
  icon?: IconName
  tone?: 'muted' | 'warn'
  title?: string
  children: ReactNode
}) {
  const color = tone === 'warn' ? 'var(--yellow)' : 'var(--text-muted)'
  return (
    <div className="mt-6 flex gap-3 items-start max-w-[680px] rounded-lg border border-border bg-bg-secondary px-4 py-3.5">
      <span className="mt-0.5 shrink-0" style={{ color }}>
        <Icon name={icon} size={16} />
      </span>
      <div className="min-w-0 flex-1 text-sm leading-relaxed text-text-muted">
        {title && <span className="font-semibold text-text-primary">{title} </span>}
        {children}
      </div>
    </div>
  )
}

/** Inline definition of a word the reader has not met yet. */
export function Term({ children }: { children: ReactNode }) {
  return (
    <strong className="font-semibold text-text-primary underline decoration-accent/40 decoration-2 underline-offset-4">
      {children}
    </strong>
  )
}

export function CodeBlock({
  code,
  filename,
  copyLabel,
}: {
  code: string
  filename?: string
  /** Accessible name for the copy button; omit to render without one. */
  copyLabel?: string
}) {
  return (
    <div className="rounded-lg border border-border overflow-hidden bg-code-bg">
      {(filename || copyLabel) && (
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-border bg-bg-tertiary">
          <span className="font-mono text-[11px] text-text-muted truncate">{filename}</span>
          {copyLabel && <CopyTextButton text={code} label={copyLabel} className="bg-bg" />}
        </div>
      )}
      <pre className="p-3.5 overflow-x-auto font-mono text-[12.5px] leading-relaxed text-text-primary m-0">
        <code>{code}</code>
      </pre>
    </div>
  )
}
