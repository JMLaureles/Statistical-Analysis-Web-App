import { describe, expect, it } from 'vitest'
import { renderDashboardHtml, renderReportHtml } from './renderers'

describe('communication renderers', () => {
  it('escapes dashboard content', () => {
    const html = renderDashboardHtml({ id: 'd', title: '<Dashboard>', layout: [{ id: 'k', x: 0, y: 0, width: 1, height: 1, widget: { type: 'kpi', title: 'Rows', value: 10 } }] })
    expect(html).toContain('&lt;Dashboard&gt;')
    expect(html).toContain('10')
  })
  it('renders report findings and recommendations', () => {
    const html = renderReportHtml({ id: 'r', title: 'Report', sections: [{ type: 'insight', finding: 'Support is higher.', recommendation: 'Review onboarding.' }] })
    expect(html).toContain('Support is higher.')
    expect(html).toContain('Review onboarding.')
  })
})
