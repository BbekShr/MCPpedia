import MayaChart from './MayaChart'
import type { BlogChart } from '@/lib/blog'

/**
 * A chart in a blog post, looked up by id from the post's frontmatter. Posts
 * reference a chart, they never carry a spec: the spec is built in code from
 * the same counts as the text (bots/lib/data-study.ts).
 *
 * The data table is rendered on the server, so the numbers are in the HTML for
 * readers without JavaScript, for crawlers and for anyone who wants to copy them.
 */
export default function Chart({ id, charts }: { id?: unknown; charts?: Record<string, BlogChart> }) {
  const chart = typeof id === 'string' ? charts?.[id] : undefined
  if (!chart) return null

  const rows = Array.isArray(chart.spec.data) ? (chart.spec.data as Array<Record<string, unknown>>) : []
  const fields = rows.length > 0 ? Object.keys(rows[0]) : []
  const titles = (chart.spec.titles || {}) as Record<string, string>
  const cell = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US') : String(v ?? ''))

  return (
    <figure className="not-prose blog-chart my-10">
      <div className="text-base font-bold text-text-primary mb-3">{chart.title}</div>
      <MayaChart spec={chart.spec} />
      <figcaption className="mt-3 text-sm text-text-muted">{chart.caption}</figcaption>
      {rows.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-accent">Show the data</summary>
          <table className="mt-3 w-full border-collapse text-left">
            <thead>
              <tr>
                {fields.map(f => (
                  <th key={f} className="border-b border-border py-1.5 pr-4 font-semibold capitalize">{titles[f] || f}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {fields.map(f => (
                    <td key={f} className="border-b border-border-muted py-1.5 pr-4 tabular-nums">{cell(row[f])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  )
}
