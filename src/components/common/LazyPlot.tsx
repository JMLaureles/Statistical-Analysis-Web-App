import { lazy, Suspense } from 'react'
import type { PlotParams } from 'react-plotly.js'

const Plot = lazy(async () => {
  const [factoryModule, plotlyModule] = await Promise.all([
    import('react-plotly.js/factory'),
    import('plotly.js-gl2d-dist-min'),
  ])
  return { default: factoryModule.default(plotlyModule.default) }
})

export function LazyPlot(props: PlotParams) {
  return <Suspense fallback={<div className="dashboard-chart-loading" role="status">Loading chart…</div>}><Plot {...props} /></Suspense>
}
