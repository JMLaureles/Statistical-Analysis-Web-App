import { lazy, Suspense, useMemo } from 'react'
import type { AnalysisResultTable } from '../../analysis'

const Plot = lazy(async () => {
  const [factoryModule, plotlyModule] = await Promise.all([
    import('react-plotly.js/factory'),
    import('plotly.js-gl2d-dist-min'),
  ])
  return { default: factoryModule.default(plotlyModule.default) }
})

const plotConfig = { responsive: true, displaylogo: false }
const plotStyle = { width: '100%', height: '100%' }
const maxDisplayedCategories = 30

export function CategoricalPlot({
  table,
  kind,
  variable,
}: {
  table: AnalysisResultTable
  kind: 'goodness-of-fit' | 'contingency'
  variable: string
}) {
  const plot = useMemo(() => {
    if (kind === 'goodness-of-fit') {
      const rows = table.rows.slice(0, maxDisplayedCategories)
      const labels = rows.map((row) => String(row.category ?? ''))
      return {
        data: [
          {
            type: 'bar' as const,
            name: 'Observed',
            x: labels,
            y: rows.map((row) => typeof row.observed === 'number' ? row.observed : 0),
            marker: { color: '#3b82f6' },
          },
          {
            type: 'bar' as const,
            name: 'Expected',
            x: labels,
            y: rows.map((row) => typeof row.expected === 'number' ? row.expected : 0),
            marker: { color: '#94a3b8' },
          },
        ] as Plotly.Data[],
        layout: {
          autosize: true,
          barmode: 'group',
          margin: { l: 56, r: 18, t: 18, b: 72 },
          paper_bgcolor: '#ffffff',
          plot_bgcolor: '#ffffff',
          xaxis: { title: { text: variable }, gridcolor: '#edf1f5', automargin: true },
          yaxis: { title: { text: 'Frequency' }, gridcolor: '#edf1f5', rangemode: 'tozero' },
          legend: { orientation: 'h' as const, y: 1.12 },
        } satisfies Partial<Plotly.Layout>,
        omitted: Math.max(0, table.rows.length - rows.length),
      }
    }

    const categoryColumns = table.columns.slice(1, -1)
    const rows = table.rows.slice(0, maxDisplayedCategories)
    const columns = categoryColumns.slice(0, maxDisplayedCategories)
    const labels = columns.map(({ label }) => label)
    const yLabels = rows.map((row) => String(row.rowCategory ?? ''))
    return {
      data: [{
        type: 'heatmap' as const,
        x: labels,
        y: yLabels,
        z: rows.map((row) => columns.map(({ key }) => {
          const value = row[key]
          return typeof value === 'number' ? value : 0
        })),
        colorscale: 'Blues',
        colorbar: { title: { text: 'Observed' } },
        hovertemplate: `${variable} categories<br>%{y} × %{x}: %{z}<extra></extra>`,
      }] as Plotly.Data[],
      layout: {
        autosize: true,
        margin: { l: 96, r: 56, t: 18, b: 72 },
        paper_bgcolor: '#ffffff',
        plot_bgcolor: '#ffffff',
        xaxis: { title: { text: table.columns[0]?.label ?? 'Column category' }, automargin: true },
        yaxis: { title: { text: table.columns[0]?.label ?? 'Row category' }, automargin: true },
      } satisfies Partial<Plotly.Layout>,
      omitted: Math.max(0, table.rows.length - rows.length, categoryColumns.length - columns.length),
    }
  }, [kind, table, variable])

  return (
    <div className="analysis-plot categorical-plot">
      {plot.omitted > 0 && (
        <p className="categorical-plot-note">
          Visualization limited to the first {maxDisplayedCategories} categories on each axis. Full results remain in the tables.
        </p>
      )}
      <Suspense fallback={<div className="analysis-plot-loading">Loading visualization…</div>}>
        <Plot data={plot.data} layout={plot.layout} config={plotConfig} useResizeHandler style={plotStyle} />
      </Suspense>
    </div>
  )
}
