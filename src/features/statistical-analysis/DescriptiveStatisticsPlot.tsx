import { lazy, Suspense, useMemo } from 'react'

const Plot = lazy(async () => {
  const [factoryModule, plotlyModule] = await Promise.all([
    import('react-plotly.js/factory'),
    import('plotly.js-gl2d-dist-min'),
  ])
  return { default: factoryModule.default(plotlyModule.default) }
})

const plotConfig = {
  responsive: true,
  displaylogo: false,
  scrollZoom: true,
}
const plotStyle = { width: '100%', height: '100%' }

export function DescriptiveStatisticsPlot({
  values,
  variable,
  visualization,
}: {
  values: readonly number[]
  variable: string
  visualization: 'histogram' | 'box-plot'
}) {
  const data = useMemo<Plotly.Data[]>(() => visualization === 'histogram'
    ? [{
      type: 'histogram',
      x: [...values],
      marker: { color: '#3b82f6', line: { color: '#2563eb', width: 1 } },
      hovertemplate: 'Value: %{x}<br>Count: %{y}<extra></extra>',
    }]
    : [{
      type: 'box',
      y: [...values],
      boxpoints: 'outliers',
      quartilemethod: 'linear',
      marker: { color: '#3b82f6', outliercolor: '#dc2626', size: 5 },
      line: { color: '#2563eb' },
      hovertemplate: 'Value: %{y}<extra></extra>',
    }], [values, visualization])
  const layout = useMemo<Partial<Plotly.Layout>>(() => ({
    autosize: true,
    showlegend: false,
    margin: { l: 54, r: 18, t: 18, b: 48 },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    xaxis: {
      title: { text: visualization === 'histogram' ? variable : '' },
      gridcolor: '#edf1f5',
      zerolinecolor: '#dfe6ed',
    },
    yaxis: {
      title: { text: visualization === 'histogram' ? 'Count' : variable },
      gridcolor: '#edf1f5',
      zerolinecolor: '#dfe6ed',
    },
  }), [variable, visualization])

  return (
    <div className="analysis-plot">
      <Suspense fallback={<div className="analysis-plot-loading">Loading visualization…</div>}>
        <Plot
          data={data}
          layout={layout}
          config={plotConfig}
          useResizeHandler
          style={plotStyle}
        />
      </Suspense>
    </div>
  )
}
