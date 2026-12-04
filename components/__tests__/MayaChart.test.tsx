import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import MayaChart from '../charts/MayaChart'

const html = (label: string) =>
  renderToStaticMarkup(
    <MayaChart spec={{ type: 'bar', x: 'label', y: 'count', data: [{ label, count: 5 }] }} />,
  )

describe('MayaChart', () => {
  it('renders a sized <maya-chart> with the spec as a JSON child', () => {
    const out = html('10-19')
    expect(out).toMatch(/^<maya-chart style="display:block;height:260px">/)
    const json = out.match(/<script type="application\/json">(.*)<\/script>/)?.[1] ?? ''
    expect(JSON.parse(json)).toEqual({ type: 'bar', x: 'label', y: 'count', data: [{ label: '10-19', count: 5 }] })
  })

  // Server names are scraped data. A label holding </script> must not be able
  // to close the JSON block and inject markup.
  it('cannot be broken out of by a hostile label', () => {
    const evil = '</script><script>alert(1)</script><img src=x onerror=alert(1)>'
    const out = html(evil)
    expect(out.match(/<\/script>/g)).toHaveLength(1)
    expect(out).not.toContain('<img')
    const json = out.match(/<script type="application\/json">(.*)<\/script>/)?.[1] ?? ''
    expect(JSON.parse(json).data[0].label).toBe(evil)
  })
})
