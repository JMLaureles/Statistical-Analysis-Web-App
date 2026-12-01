import { lazy, Suspense, useMemo } from 'react'
import type { AnalysisDiagnosticData } from '../../analysis'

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

export function RegressionDiagnosticsPlot({
  diagnostics,
  selectedDiagnostic,
  dependentVariable,
  predictorNames,
}: {
  diagnostics: readonly AnalysisDiagnosticData[]
  selectedDiagnostic: string
  dependentVariable: string
  predictorNames: readonly string[]
}) {
  const selected = diagnostics.find(({ id }) => id === selectedDiagnostic)
  const observed = selected?.id === 'fitted-line'
    ? diagnostics.find(({ id }) => id === 'observed-values')
    : undefined
  const qqRange = useMemo(() => (
    selected?.id === 'normal-qq' && selected.y
      ? [
        Math.min(...selected.x, ...selected.y),
        Math.max(...selected.x, ...selected.y),
      ] as const
      : undefined
  ), [selected])
  const data = useMemo<Plotly.Data[]>(() => {
    if (!selected) return []
    if (selected.kind === 'histogram') {
      return [{
        type: 'histogram',
        x: selected.x,
        name: selected.label,
        marker: { color: '#3b82f6', opacity: 0.76 },
        hovertemplate: 'Residual: %{x}<br>Count: %{y}<extra></extra>',
      }]
    }

    const traces: Plotly.Data[] = []
    if (observed && observed.y) {
      traces.push({
        type: 'scattergl',
        mode: 'markers',
        x: observed.x,
        y: observed.y,
        name: 'Observed',
        marker: { color: '#3b82f6', size: 7, opacity: 0.72 },
      })
    }
    if (selected.y) {
      traces.push({
        type: 'scattergl',
        mode: selected.kind === 'regression-line' ? 'lines' : 'markers',
        x: selected.x,
        y: selected.y,
        name: selected.label,
        marker: { color: '#3b82f6', size: 6, opacity: 0.72 },
        line: { color: '#dc2626', width: 2 },
        hovertemplate: '%{x}<br>%{y}<extra></extra>',
      })
    }
    return traces
  }, [observed, selected])
  const layout = useMemo<Partial<Plotly.Layout>>(() => ({
    autosize: true,
    showlegend: selected?.id === 'fitted-line',
    margin: { l: 62, r: 18, t: 18, b: 54 },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    xaxis: {
      title: {
        text: selected?.id === 'observed-values' || selected?.id === 'fitted-line'
          ? predictorNames[0] ?? 'Predictor'
          : selected?.id === 'normal-qq'
            ? 'Theoretical normal quantiles'
            : selected?.id === 'residuals-vs-fitted'
              ? 'Fitted values'
              : 'Residuals',
      },
      gridcolor: '#edf1f5',
    },
    yaxis: {
      title: {
        text: selected?.id === 'observed-values' || selected?.id === 'fitted-line'
          ? dependentVariable
          : selected?.id === 'normal-qq'
            ? 'Standardized residual quantiles'
            : selected?.id === 'residuals-vs-fitted'
              ? 'Residuals'
              : 'Count',
      },
      gridcolor: '#edf1f5',
    },
    shapes: selected?.id === 'residuals-vs-fitted'
      ? [{
        type: 'line',
        xref: 'paper',
        x0: 0,
        x1: 1,
        y0: 0,
        y1: 0,
        line: { color: '#94a3b8', dash: 'dash' },
      }]
      : qqRange
        ? [{
          type: 'line',
          x0: qqRange[0],
          x1: qqRange[1],
          y0: qqRange[0],
          y1: qqRange[1],
          line: { color: '#94a3b8', dash: 'dash' },
        }]
        : [],
  }), [dependentVariable, predictorNames, qqRange, selected])

  if (!selected) return null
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
