import { useMemo, useState } from 'react'
import { Check, Database, Download, Play, Save, Sparkles } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { profileDataset } from '../../domain/datasets/dataQuality'
import type { ChurnCaseStudyStepId } from './caseStudies'
import { churnCaseStudySteps, createChurnCaseStudyDataset } from './caseStudies'
import { calculateChurnSummary, getChurnInsight } from './churnInsights'
import { useAppStore } from '../../store'
import { cloneDataset } from '../../domain/datasets/snapshots'
import type { ProjectDocument } from '../../domain/projects/types'
import { listLocalProjects, loadLocalProject, loadLocalProjectById, saveLocalProject } from '../../infrastructure/persistence/localProjectStorage'

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character)
}

export function CaseStudyWorkspace({ onOpenWorkspace }: { onOpenWorkspace: (tab: 'chart' | 'spreadsheet' | 'analysis' | 'sql') => void }) {
  const state = useAppStore(useShallow((store) => ({
    dataset: store.dataset,
    progress: store.caseStudyProgress,
    setDataset: store.setDataset,
    setCaseStudyProgress: store.setCaseStudyProgress,
    fillMissingValues: store.fillMissingValues,
    setXVar: store.setXVar,
    setYVar: store.setYVar,
    setGroupVar: store.setGroupVar,
    setLabelVar: store.setLabelVar,
    transformations: store.transformations,
  })))
  const quality = useMemo(() => state.dataset ? profileDataset(state.dataset) : null, [state.dataset])
  const churnSummary = useMemo(() => state.dataset ? calculateChurnSummary(state.dataset) : null, [state.dataset])
  const [finding, setFinding] = useState(state.progress?.notes.finding ?? '')
  const [savedProjects, setSavedProjects] = useState(() => listLocalProjects())
  const completed = new Set(state.progress?.completedStepIds ?? [])

  const startCaseStudy = () => {
    state.setDataset(createChurnCaseStudyDataset())
    state.setCaseStudyProgress({ caseStudyId: 'customer-churn', completedStepIds: ['context'], notes: {} })
  }

  const completeStep = (stepId: ChurnCaseStudyStepId) => {
    if (!state.progress) return
    state.setCaseStudyProgress({
      ...state.progress,
      completedStepIds: [...new Set([...state.progress.completedStepIds, stepId])],
    })
  }

  const cleanRegion = () => {
    state.fillMissingValues('Region', 'Unknown')
    if (state.progress) {
      state.setCaseStudyProgress({
        ...state.progress,
        completedStepIds: [...new Set([...state.progress.completedStepIds, 'quality', 'clean'])],
      })
    }
  }

  const loadSavedProject = (id?: string) => {
    const project = id ? loadLocalProjectById(id) : loadLocalProject()
    const snapshot = project?.datasets[project.datasets.length - 1]
    if (!project || !snapshot) return
    state.setDataset(cloneDataset(snapshot.dataset))
    state.setCaseStudyProgress(project.caseStudy ?? null)
    setFinding(project.caseStudy?.notes.finding ?? '')
  }

  const updateFinding = (value: string) => {
    setFinding(value)
    if (!state.progress) return
    state.setCaseStudyProgress({ ...state.progress, notes: { ...state.progress.notes, finding: value } })
  }

  const completeAndOpen = (stepId: ChurnCaseStudyStepId, tab: 'chart' | 'analysis' | 'sql') => {
    completeStep(stepId)
    if (tab === 'chart') {
      state.setXVar('Support Tickets'); state.setYVar('Monthly Spend'); state.setGroupVar('Churn'); state.setLabelVar('Customer')
    }
    onOpenWorkspace(tab)
  }

  const saveProject = () => {
    if (!state.dataset || !state.progress) return
    const now = new Date().toISOString()
    const project: ProjectDocument = {
      schemaVersion: 1, id: 'customer-churn-case-study', name: 'Customer churn case study', description: 'ScatterLab Phase 1 guided case study', createdAt: now, updatedAt: now,
      caseStudy: state.progress, sources: [{ id: 'case-study', name: 'Customer churn case study', kind: 'generated', importedAt: now }],
      datasets: [{ id: 'working-dataset', dataset: cloneDataset(state.dataset), sourceId: 'case-study', createdAt: now }], transformations: state.transformations,
      queries: [], analyses: [], dashboards: [], reports: [], preferences: { theme: 'system', reducedMotion: false },
    }
    saveLocalProject(project)
    setSavedProjects(listLocalProjects())
  }

  const exportReport = () => {
    if (!churnSummary || !state.dataset) return
    const insight = escapeHtml(finding.trim() || getChurnInsight(churnSummary))
    const rows = churnSummary.groups.map((group) => `<tr><td>${escapeHtml(group.label)}</td><td>${group.count}</td><td>${group.averageMonthlySpend.toFixed(1)}</td><td>${group.averageSupportTickets.toFixed(1)}</td><td>${group.averageTenureMonths.toFixed(1)}</td></tr>`).join('')
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Customer Churn Case Study</title><style>body{font-family:Arial,sans-serif;max-width:860px;margin:40px auto;color:#1e293b;line-height:1.5}table{border-collapse:collapse;width:100%;margin:20px 0}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#f1f5f9}.metric{display:inline-block;margin-right:28px}.metric strong{display:block;font-size:24px;color:#2563eb}</style></head><body><h1>Customer Churn Case Study</h1><p><strong>Business question:</strong> Which customer behaviors appear associated with churn?</p><div class="metric"><strong>${churnSummary.totalCustomers}</strong>customers</div><div class="metric"><strong>${Math.round(churnSummary.churnRate * 100)}%</strong>churn rate</div><h2>Finding</h2><p>${insight}</p><h2>Group summary</h2><table><thead><tr><th>Churn</th><th>Customers</th><th>Avg. monthly spend</th><th>Avg. support tickets</th><th>Avg. tenure</th></tr></thead><tbody>${rows}</tbody></table><p><em>Data is synthetic and patterns are descriptive, not causal.</em></p></body></html>`
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'customer-churn-case-study.html'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const activeStep = completed.has('clean') ? completed.has('query') ? completed.has('explore') ? completed.has('compare') ? 'complete' : 'compare' : 'explore' : 'query' : 'clean'

  if (!state.progress) {
    return (
      <main className="workspace case-study-workspace">
        <section className="case-study-landing">
          <div className="case-study-icon"><Sparkles size={28} /></div>
          <p className="eyebrow">Guided case study</p>
          <h1>Find the drivers of customer churn</h1>
          <p>Practice an end-to-end analyst workflow with a realistic customer dataset, data-quality review, cleaning decision, visualization, and statistical comparison.</p>
          <button className="button primary" onClick={startCaseStudy}><Play size={15} /> Start churn case study</button>
          {savedProjects.length > 0 && <div className="saved-projects"><strong>Saved projects</strong>{savedProjects.map((project) => <button className="text-button" key={project.id} onClick={() => loadSavedProject(project.id)}>{project.name}</button>)}</div>}
          <div className="case-study-meta"><span><Database size={14} /> 10 customers</span><span>6 guided steps</span><span>Runs locally in your browser</span></div>
        </section>
      </main>
    )
  }

  return (
    <main className="workspace case-study-workspace">
      <header className="case-study-header">
        <div>
          <p className="eyebrow">Guided case study</p>
          <h1>Find the drivers of customer churn</h1>
          <p>Use the evidence in the dataset to explain which customers may need retention attention.</p>
        </div>
        <div className="case-study-progress"><strong>{completed.size} / {churnCaseStudySteps.length}</strong><span>steps complete</span></div>
      </header>
      <div className="case-study-content">
        <section className="case-study-steps" aria-label="Case study steps">
          {churnCaseStudySteps.map((step, index) => {
            const isComplete = completed.has(step.id)
            return (
              <article className={`case-study-step${isComplete ? ' complete' : ''}`} key={step.id}>
                <div className="case-study-step-number">{isComplete ? <Check size={14} /> : index + 1}</div>
                <div><h2>{step.title}</h2><p>{step.description}</p></div>
              </article>
            )
          })}
        </section>
        <section className="case-study-panel" aria-label="Current case study task">
          {activeStep === 'clean' && <>
            <h2>Clean the dataset</h2>
            <p>One region is missing. Fill it before comparing churn groups so every customer has a usable segment label.</p>
            {quality && <div className="quality-summary"><div className="attention"><strong>{quality.missingCells}</strong><span>Missing cells</span></div><div><strong>{quality.duplicateRows}</strong><span>Duplicate rows</span></div></div>}
            <div className="case-study-actions"><button className="button" onClick={() => { completeStep('quality'); onOpenWorkspace('spreadsheet') }}>Inspect spreadsheet</button><button className="button primary" disabled={!quality?.columns.some((column) => column.name === 'Region' && column.missing > 0)} onClick={cleanRegion}>Fill missing region</button></div>
          </>}
          {activeStep === 'explore' && <>
            <h2>Explore relationships</h2><p>Look for patterns between monthly spend, support tickets, tenure, and churn. The suggested view uses support tickets on the X-axis, monthly spend on the Y-axis, and churn as the group.</p>
            <div className="case-study-callout"><strong>Suggested question</strong><span>Do churned customers appear to contact support more often?</span></div>
            <div className="case-study-actions"><button className="button primary" onClick={() => completeAndOpen('explore', 'chart')}>Open suggested chart</button></div>
          </>}
          {activeStep === 'query' && <>
            <h2>Query churn groups</h2><p>Use the local SQL workspace to count customers by churn status and calculate their average support-ticket volume.</p>
            <div className="case-study-callout"><strong>Suggested query</strong><span>Group by Churn and compare average Support Tickets.</span></div>
            <div className="case-study-actions"><button className="button primary" onClick={() => completeAndOpen('query', 'sql')}>Open SQL workspace</button></div>
          </>}
          {activeStep === 'compare' && <>
            <h2>Compare churn groups</h2><p>Use the statistical-analysis workspace to compare the churned and retained groups, then interpret the result with appropriate caution.</p>
            <div className="case-study-callout"><strong>Suggested method</strong><span>Use an independent-samples comparison with Monthly Spend as the outcome and Churn as the grouping variable.</span></div>
            <div className="case-study-actions"><button className="button primary" onClick={() => completeAndOpen('compare', 'analysis')}>Open statistical analysis</button></div>
          </>}
          {activeStep === 'complete' && churnSummary && <>
            <h2>Write your finding</h2><p>Summarize the evidence in plain language, include a business implication, and mention the small synthetic sample limitation.</p>
            <textarea className="case-study-finding" value={finding} onChange={(event) => updateFinding(event.target.value)} placeholder={getChurnInsight(churnSummary)} aria-label="Case study finding" />
            <div className="quality-summary"><div><strong>{churnSummary.totalCustomers}</strong><span>Customers</span></div><div><strong>{Math.round(churnSummary.churnRate * 100)}%</strong><span>Churn rate</span></div><div><strong>{churnSummary.groups.find((group) => group.label === 'Yes')?.averageSupportTickets.toFixed(1) ?? '—'}</strong><span>Avg. tickets, churned</span></div><div><strong>{churnSummary.groups.find((group) => group.label === 'No')?.averageSupportTickets.toFixed(1) ?? '—'}</strong><span>Avg. tickets, retained</span></div></div>
            <div className="case-study-actions"><button className="button primary" onClick={exportReport}><Download size={14} /> Export HTML report</button></div>
            <div className="case-study-actions"><button className="button" onClick={saveProject}><Save size={14} /> Save project locally</button></div>
          </>}
          {quality && (
            activeStep === 'clean' && <div className="quality-summary">
              <div><strong>{quality.rowCount}</strong><span>Rows</span></div>
              <div><strong>{quality.columnCount}</strong><span>Columns</span></div>
              <div className={quality.missingCells ? 'attention' : ''}><strong>{quality.missingCells}</strong><span>Missing cells</span></div>
              <div className={quality.duplicateRows ? 'attention' : ''}><strong>{quality.duplicateRows}</strong><span>Duplicate rows</span></div>
            </div>
          )}
          {quality && activeStep === 'clean' && <div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Column</th><th>Type</th><th>Missing</th><th>Unique</th></tr></thead><tbody>{quality.columns.map((column) => <tr key={column.name}><td>{column.name}</td><td>{column.type}</td><td>{column.missing}</td><td>{column.unique}</td></tr>)}</tbody></table></div>}
          <div className="case-study-next-actions">
            {activeStep !== 'complete' && <button className="text-button" onClick={() => onOpenWorkspace('chart')}>Open chart workspace</button>}
            {activeStep !== 'complete' && <button className="text-button" onClick={() => onOpenWorkspace('analysis')}>Open statistical analysis</button>}
            {activeStep !== 'complete' && <button className="text-button" onClick={() => onOpenWorkspace('sql')}>Open SQL workspace</button>}
          </div>
        </section>
      </div>
    </main>
  )
}

