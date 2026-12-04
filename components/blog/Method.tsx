/** How the numbers in a post were counted, and what they cannot tell you. */
export default function Method({ asOf, children }: { asOf?: unknown; children: React.ReactNode }) {
  const date = typeof asOf === 'string' ? asOf : ''
  return (
    <aside className="not-prose my-10 rounded-xl border border-border bg-bg-secondary px-6 py-5">
      <div className="text-xs font-bold uppercase tracking-wider text-text-muted mb-3">
        How this was counted{date && <span className="font-normal normal-case tracking-normal"> · as of {date}</span>}
      </div>
      <div className="text-sm leading-relaxed text-text-primary [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mt-3 [&_li]:mb-1.5 [&_p]:mb-2 [&_p:last-child]:mb-0">
        {children}
      </div>
    </aside>
  )
}
