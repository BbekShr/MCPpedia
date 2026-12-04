'use client'

import { useEffect, useRef, useState } from 'react'

export interface ChapterLink {
  id: string
  label: string
}

/**
 * Chapter navigation for the lesson: a sticky rail beside the text on wide
 * screens, a sideways-scrolling bar under the site nav on narrow ones.
 *
 * Both are plain anchor links, so they work with JavaScript off. The script
 * only adds the "you are here" highlight.
 */
export default function ChapterRail({ chapters }: { chapters: ChapterLink[] }) {
  const [active, setActive] = useState(chapters[0]?.id ?? '')
  const chipsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const sections = chapters
      .map(c => document.getElementById(c.id))
      .filter((el): el is HTMLElement => el !== null)
    if (sections.length === 0) return

    // A thin band a quarter of the way down the viewport: whichever chapter
    // crosses it is the one being read.
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id)
        }
      },
      { rootMargin: '-25% 0px -70% 0px' },
    )
    sections.forEach(s => observer.observe(s))
    return () => observer.disconnect()
  }, [chapters])

  // Keep the active chip in view. Scrolls the bar itself, never the page.
  useEffect(() => {
    const bar = chipsRef.current
    const chip = bar?.querySelector<HTMLElement>(`[data-chip="${active}"]`)
    if (!bar || !chip) return
    bar.scrollTo({ left: chip.offsetLeft - bar.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' })
  }, [active])

  const activeIndex = Math.max(0, chapters.findIndex(c => c.id === active))

  return (
    <>
      {/* Narrow screens */}
      <nav
        aria-label="Chapters"
        className="lg:hidden sticky top-14 z-40 -mx-4 border-b border-border-muted bg-bg/90 backdrop-blur-md"
      >
        <div ref={chipsRef} className="lesson-chips relative flex gap-1.5 overflow-x-auto px-4 py-2">
          {chapters.map((c, i) => {
            const on = c.id === active
            return (
              <a
                key={c.id}
                href={`#${c.id}`}
                data-chip={c.id}
                aria-current={on ? 'true' : undefined}
                className={`shrink-0 rounded-full px-3 py-1 text-xs whitespace-nowrap border ${
                  on
                    ? 'bg-accent text-accent-fg border-accent font-medium'
                    : 'border-border-muted text-text-muted hover:text-text-primary'
                }`}
              >
                <span className="font-mono tabular-nums opacity-70 mr-1.5">{i + 1}</span>
                {c.label}
              </a>
            )
          })}
        </div>
      </nav>

      {/* Wide screens */}
      <nav aria-label="Chapters" className="hidden lg:block sticky top-24 self-start">
        <div className="text-[11px] uppercase tracking-[0.08em] text-text-muted mb-3">
          In this guide
        </div>
        <ol className="relative m-0 p-0 list-none border-l border-border-muted">
          {chapters.map((c, i) => {
            const on = c.id === active
            const done = i < activeIndex
            return (
              <li key={c.id}>
                <a
                  href={`#${c.id}`}
                  aria-current={on ? 'true' : undefined}
                  className={`-ml-px flex items-baseline gap-2.5 border-l-2 py-1.5 pl-3.5 text-[13px] leading-snug ${
                    on
                      ? 'border-accent text-text-primary font-medium'
                      : done
                        ? 'border-accent/30 text-text-muted hover:text-text-primary'
                        : 'border-transparent text-text-muted hover:text-text-primary'
                  }`}
                >
                  <span className={`font-mono text-[11px] tabular-nums ${on ? 'text-accent' : ''}`}>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {c.label}
                </a>
              </li>
            )
          })}
        </ol>
      </nav>
    </>
  )
}
