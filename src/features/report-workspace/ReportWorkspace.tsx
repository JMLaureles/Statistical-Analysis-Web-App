import { Download, Printer, Save } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAppStore } from '../../store'
import { calculateChurnSummary, getChurnInsight } from '../case-study/churnInsights'
import type { ReportDocument } from '../../domain/projects/types'
import { downloadHtml, renderReportHtml } from '../communication/renderers'

const STORAGE_KEY = 'scatterlab.phase3.report'
export function ReportWorkspace() {
  const dataset = useAppStore((state) => state.dataset)
  const [title, setTitle] = useState('Analysis report')
  const [author, setAuthor] = useState('')
  const [finding, setFinding] = useState(() => dataset ? getChurnInsight(calculateChurnSummary(dataset)) : '')
  const [recommendation, setRecommendation] = useState('')
  const visibleFinding = finding || (dataset ? getChurnInsight(calculateChurnSummary(dataset)) : '')
  const report = useMemo<ReportDocument>(() => ({ id: 'report-1', title, author, sections: [{ type: 'heading', text: 'Executive summary' }, { type: 'insight', finding: visibleFinding, recommendation }, { type: 'text', markdown: 'Data limitations and assumptions should be reviewed before acting on this result.' }] }), [author, recommendation, title, visibleFinding])
  const save = () => window.localStorage.setItem(STORAGE_KEY, JSON.stringify(report))
  return <main className="workspace communication-workspace report-workspace">
    <header className="workspace-heading"><div><p className="eyebrow">Report editor</p><h1>Turn analysis into a clear recommendation</h1><p>Write the context, evidence, limitation, and next action in one reusable report.</p></div><span className="workspace-badge">Draft</span></header>
    <section className="report-editor"><label>Report title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>Author<input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="Optional" /></label><label>Finding<textarea value={finding} onChange={(event) => setFinding(event.target.value)} placeholder="What does the evidence show?" /></label><label>Recommendation<textarea value={recommendation} onChange={(event) => setRecommendation(event.target.value)} placeholder="What should happen next?" /></label></section>
    <article className="report-preview"><p className="eyebrow">Preview</p><h2>{title}</h2>{author && <p className="muted">Prepared by {author}</p>}<h3>Executive summary</h3><div className="report-callout"><strong>Finding</strong><p>{visibleFinding || 'Add a finding above.'}</p>{recommendation && <><strong>Recommendation</strong><p>{recommendation}</p></>}</div><p className="muted">Data limitations and assumptions should be reviewed before acting on this result.</p></article>
    <div className="communication-footer"><button className="button primary" onClick={save}><Save size={14} /> Save report</button><button className="button" onClick={() => downloadHtml('scatterlab-report.html', renderReportHtml(report))}><Download size={14} /> Export HTML</button><button className="button" onClick={() => window.print()}><Printer size={14} /> Print</button></div>
  </main>
}
