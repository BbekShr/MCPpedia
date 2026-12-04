/** The three or four things a reader should leave with, placed at the top of a post. */
export default function KeyFindings({ children }: { children: React.ReactNode }) {
  return (
    <aside className="not-prose my-8 rounded-xl border border-accent/30 bg-accent/5 px-6 py-5">
      <div className="text-xs font-bold uppercase tracking-wider text-accent mb-3">Key findings</div>
      <div className="text-[15px] leading-relaxed text-text-primary [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mb-2 [&_li:last-child]:mb-0 [&_p]:mb-2 [&_p:last-child]:mb-0">
        {children}
      </div>
    </aside>
  )
}
