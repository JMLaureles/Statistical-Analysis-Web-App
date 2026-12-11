import { describe, expect, it } from 'vitest'
import { createDataset } from './utils/data'
import { applyTransformation } from './domain/transformations/applyTransformation'
import { executeSimpleSql } from './features/sql-workspace/simpleSql'
import { buildTimeSeries, forecastMovingAverage } from './features/time-series/timeSeries'
import { renderDashboardHtml, renderReportHtml } from './features/communication/renderers'

describe('portfolio workflow integration', () => {
  it('connects cleaning, SQL, time-series, dashboard, and report outputs', () => {
    const source = createDataset('workflow', [['Date', 'Revenue', 'Segment'], ['2026-01-01', '10', 'A'], ['2026-02-01', '', 'A'], ['2026-03-01', '30', 'B']])
    const cleaned = applyTransformation(source, { id: 'fill', type: 'fill-missing', label: 'Fill revenue', parameters: { column: 'Revenue', value: 20 }, enabled: true, createdAt: '2026-12-11' })
    const sql = executeSimpleSql(cleaned, 'SELECT Segment, AVG(Revenue) AS average_revenue FROM dataset GROUP BY Segment')
    const series = buildTimeSeries(cleaned, 'Date', 'Revenue')
    const dashboard = renderDashboardHtml({ id: 'dashboard', title: 'Workflow dashboard', layout: [{ id: 'kpi', x: 0, y: 0, width: 1, height: 1, widget: { type: 'kpi', title: 'Rows', value: cleaned.rows.length } }] })
    const report = renderReportHtml({ id: 'report', title: 'Workflow report', sections: [{ type: 'insight', finding: `SQL returned ${sql.rows.length} groups and forecast starts at ${forecastMovingAverage(series, 1, 2)[0].value}.` }] })
    expect(sql.rows).toHaveLength(2)
    expect(dashboard).toContain('Workflow dashboard')
    expect(report).toContain('forecast starts')
  })
})
