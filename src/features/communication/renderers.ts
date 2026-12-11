import type { DashboardDocument, ReportDocument } from '../../domain/projects/types'

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ?? character)
}

function shell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>body{font-family:Arial,sans-serif;max-width:1100px;margin:40px auto;padding:0 20px;color:#1e293b;line-height:1.5}h1,h2{color:#0f172a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px}.card{padding:16px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc}.value{display:block;font-size:28px;font-weight:700;color:#2563eb}table{border-collapse:collapse;width:100%;margin:18px 0}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#f1f5f9}.muted{color:#64748b;font-size:12px}@media print{body{margin:0}.no-print{display:none}}</style></head><body>${body}</body></html>`
}

export function renderDashboardHtml(dashboard: DashboardDocument): string {
  const widgets = dashboard.layout.map(({ widget }) => {
    if (widget.type === 'kpi') return `<section class="card"><span class="muted">${escapeHtml(widget.title)}</span><span class="value">${escapeHtml(String(widget.value))}</span></section>`
    if (widget.type === 'text') return `<section class="card"><h2>${escapeHtml(widget.title ?? 'Finding')}</h2><p>${escapeHtml(widget.markdown)}</p></section>`
    if (widget.type === 'table') return `<section class="card"><h2>${escapeHtml(widget.title)}</h2><p class="muted">Table data is available in the saved dashboard project.</p></section>`
    if (widget.type === 'sql') return `<section class="card"><h2>${escapeHtml(widget.title)}</h2><p class="muted">Saved SQL result: ${escapeHtml(widget.sql)}</p></section>`
    return `<section class="card"><h2>${escapeHtml(widget.title)}</h2><p class="muted">${escapeHtml(widget.type === 'chart' ? 'Chart widget' : 'Analysis widget')}</p></section>`
  }).join('')
  return shell(dashboard.title, `<h1>${escapeHtml(dashboard.title)}</h1>${dashboard.description ? `<p class="muted">${escapeHtml(dashboard.description)}</p>` : ''}<div class="grid">${widgets}</div>`)
}

export function renderReportHtml(report: ReportDocument): string {
  const sections = report.sections.map((section) => {
    if (section.type === 'heading') return `<h2>${escapeHtml(section.text)}</h2>`
    if (section.type === 'insight') return `<section class="card"><h2>Finding</h2><p>${escapeHtml(section.finding)}</p>${section.recommendation ? `<p><strong>Recommendation:</strong> ${escapeHtml(section.recommendation)}</p>` : ''}</section>`
    if (section.type === 'text') return `<p>${escapeHtml(section.markdown)}</p>`
    return `<p class="muted">${escapeHtml(section.type)} section is linked to the saved project.</p>`
  }).join('')
  return shell(report.title, `<h1>${escapeHtml(report.title)}</h1>${report.author ? `<p class="muted">Prepared by ${escapeHtml(report.author)}</p>` : ''}${sections}`)
}

export function downloadHtml(filename: string, html: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
