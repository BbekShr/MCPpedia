'use client'

import { createElement, useEffect } from 'react'
import type { ChartSpec } from 'mayacharts'
// Registers sunburst, which draws the donuts. Safe on the server, unlike the
// element below.
import 'mayacharts/hierarchy'

// Interactive chart: the <maya-chart> custom element draws itself from the
// spec and owns tooltips, keyboard navigation, legends and animation. Colours
// and dark mode come from the maya-chart rule in app/globals.css.
export default function MayaChart({ spec, height = 260 }: { spec: ChartSpec; height?: number }) {
  // The element class extends HTMLElement, so it can only load in the browser.
  useEffect(() => { void import('mayacharts/element') }, [])
  // The spec travels as a JSON child. A `spec` prop would not work: React sets
  // it as a property once the element is defined, and the property takes an
  // object where the attribute takes a string.
  const json = JSON.stringify(spec).replace(/</g, '\\u003c')
  return createElement(
    'maya-chart',
    { style: { display: 'block', height } },
    createElement('script', { type: 'application/json', dangerouslySetInnerHTML: { __html: json } }),
  )
}
