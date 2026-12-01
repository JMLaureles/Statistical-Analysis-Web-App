import { lazy, Suspense, useMemo } from 'react'
import type { CorrelationTrendline } from '../../analysis'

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

export function CorrelationPlot({
  xValues,
  yValues,
  xVariable,
  yVariable,
  trendline,
}: {
  xValues: readonly number[]
  yValues: readonly number[]
  xVariable: string
  yVariable: string
  trendline: CorrelationTrendline | null
}) {
  const data = useMemo<Plotly.Data[]>(() => {
    const traces: Plotly.Data[] = [{
      type: 'scattergl',
      mode: 'markers',
      x: [...xValues],
      y: [...yValues],
      name: 'Observations',
      marker: { color: '#3b82f6', size: 7, opacity: 0.72 },
      hovertemplate: `${xVariable}: %{x}<br>${yVariable}: %{y}<extra></extra>`,
    }]
    if (trendline) {
      traces.push({
        type: 'scattergl',
        mode: 'lines',
        x: [...trendline.x],
        y: [...trendline.y],
        name: 'Least-squares trendline',
        line: { color: '#dc2626', width: 2 },
        hovertemplate: 'Least-squares trendline<extra></extra>',
      })
    }
    return traces
  }, [trendline, xValues, xVariable, yValues, yVariable])
  const layout = useMemo<Partial<Plotly.Layout>>(() => ({
    autosize: true,
    showlegend: Boolean(trendline),
    margin: { l: 56, r: 18, t: 18, b: 48 },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    xaxis: {
      title: { text: xVariable },
      gridcolor: '#edf1f5',
      zerolinecolor: '#dfe6ed',
    },
    yaxis: {
      title: { text: yVariable },
      gridcolor: '#edf1f5',
      zerolinecolor: '#dfe6ed',
    },
  }), [trendline, xVariable, yVariable])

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
