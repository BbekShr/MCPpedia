'use client'

import { createElement, useEffect, useRef } from 'react'

type MayaChartElement = HTMLElement & { spec: unknown }

/**
 * An interactive mayaCharts chart. The library is loaded in the browser only,
 * after hydration, and the spec is handed over as a property: nothing is
 * injected as HTML, and the server bundle never evaluates the library.
 */
export default function MayaChart({ spec }: { spec: Record<string, unknown> }) {
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    let live = true
    import('mayacharts/element')
      .then(() => {
        if (live && ref.current) (ref.current as MayaChartElement).spec = spec
      })
      .catch(() => {
        // The data table under the chart still carries every value.
      })
    return () => {
      live = false
    }
  }, [spec])

  // createElement, not JSX: <maya-chart> is not in React's intrinsic element types.
  return createElement('maya-chart', { ref })
}
