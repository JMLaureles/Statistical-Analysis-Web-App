import { lazy, Suspense, useMemo } from 'react'

const Plot = lazy(async () => {
  const [factoryModule, plotlyModule] = await Promise.all([
    import('react-plotly.js/factory'),
    import('plotly.js-gl2d-dist-min'),
  ])
  return { default: factoryModule.default(plotlyModule.default) }
})

const plotConfig = { responsive: true, displaylogo: false, scrollZoom: true }
const plotStyle = { width: '100%', height: '100%' }

export interface ComparisonPlotGroup {
  label: string
  values: readonly number[]
}

export function GroupComparisonPlot({
  groups,
  variable,
}: {
  groups: readonly ComparisonPlotGroup[]
  variable: string
}) {
  const data = useMemo<Plotly.Data[]>(() => groups.map((group) => ({
    type: 'box',
    name: group.label,
    y: [...group.values],
    boxpoints: 'outliers',
    quartilemethod: 'linear',
    marker: { color: '#3b82f6', outliercolor: '#dc2626', size: 5 },
    line: { color: '#2563eb' },
    hovertemplate: `${group.label}<br>${variable}: %{y}<extra></extra>`,
  })), [groups, variable])
  const layout = useMemo<Partial<Plotly.Layout>>(() => ({
    autosize: true,
    showlegend: false,
    margin: { l: 56, r: 18, t: 18, b: 54 },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    xaxis: { title: { text: 'Group' }, gridcolor: '#edf1f5' },
    yaxis: { title: { text: variable }, gridcolor: '#edf1f5', zerolinecolor: '#dfe6ed' },
  }), [variable])

  return (
    <div className="analysis-plot">
      <Suspense fallback={<div className="analysis-plot-loading">Loading visualization…</div>}>
        <Plot data={data} layout={layout} config={plotConfig} useResizeHandler style={plotStyle} />
      </Suspense>
    </div>
  )
}
