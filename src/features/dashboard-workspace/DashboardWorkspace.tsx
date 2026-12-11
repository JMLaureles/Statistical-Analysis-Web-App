import { BarChart3, ChevronDown, ChevronUp, Database, Download, GripVertical, Plus, Printer, Save, Table2, Type, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store'
import { profileDataset } from '../../domain/datasets/dataQuality'
import { calculateChurnSummary, getChurnInsight } from '../case-study/churnInsights'
import type { DashboardDocument, DashboardLayoutItem, DashboardWidget, SqlQuery } from '../../domain/projects/types'
import { downloadHtml, renderDashboardHtml } from '../communication/renderers'
import { LazyPlot } from '../../components/common/LazyPlot'
import { executeSimpleSql, type SqlResult } from '../sql-workspace/simpleSql'
import type { Dataset } from '../../types'

const STORAGE_KEY = 'scatterlab.phase3.dashboard'
const SQL_HISTORY_KEY = 'scatterlab.sql.history'

function readSqlHistory(): SqlQuery[] {
  try { return JSON.parse(window.localStorage.getItem(SQL_HISTORY_KEY) ?? '[]') as SqlQuery[] } catch { return [] }
}

function currentChart(dataset: Dataset | null, chart: { xVar: string; yVar: string; groupVar: string; labelVar: string }): DashboardWidget {
  const xVar = chart.xVar || dataset?.variables.find((variable) => variable.type === 'number')?.name || ''
  const yVar = chart.yVar || dataset?.variables.find((variable) => variable.type === 'number' && variable.name !== xVar)?.name || ''
  const groupVar = chart.groupVar || ''
  const labelVar = chart.labelVar || ''
  return { type: 'chart', title: `${xVar || 'X'} vs ${yVar || 'Y'}`, sourceId: 'working-dataset', chartType: 'scatter', configuration: { xVar, yVar, groupVar, labelVar } }
}

function defaultWidgets(dataset: Dataset | null): DashboardLayoutItem[] {
  if (!dataset) return []
  const quality = profileDataset(dataset); const churn = calculateChurnSummary(dataset)
  return [
    { id: 'rows', x: 0, y: 0, width: 1, height: 1, widget: { type: 'kpi', title: 'Rows', value: dataset.rows.length } },
    { id: 'columns', x: 1, y: 0, width: 1, height: 1, widget: { type: 'kpi', title: 'Columns', value: dataset.variables.length } },
    { id: 'missing', x: 2, y: 0, width: 1, height: 1, widget: { type: 'kpi', title: 'Missing cells', value: quality.missingCells } },
    { id: 'churn', x: 0, y: 1, width: 1, height: 1, widget: { type: 'kpi', title: 'Churn rate', value: dataset.variables.some((variable) => variable.name === 'Churn') ? `${Math.round(churn.churnRate * 100)}%` : '—' } },
  ]
}

function chartData(dataset: Dataset, widget: Extract<DashboardWidget, { type: 'chart' }>) {
  const configuration = widget.configuration
  const xVar = typeof configuration.xVar === 'string' ? configuration.xVar : ''
  const yVar = typeof configuration.yVar === 'string' ? configuration.yVar : ''
  const groupVar = typeof configuration.groupVar === 'string' ? configuration.groupVar : ''
  const groups = groupVar ? [...new Set(dataset.rows.map((row) => String(row[groupVar] ?? 'Missing')))] : ['All rows']
  return groups.map((group) => { const rows = groupVar ? dataset.rows.filter((row) => String(row[groupVar] ?? 'Missing') === group) : dataset.rows; return { x: rows.map((row) => row[xVar] ?? ''), y: rows.map((row) => row[yVar] ?? null), type: 'scatter' as const, mode: 'markers' as const, name: group, text: rows.map((_, index) => `Row ${index + 1}`) } })
}

function analysisSummary(dataset: Dataset) {
  return dataset.variables.filter((variable) => variable.type === 'number').slice(0, 3).map((variable) => { const values = dataset.rows.map((row) => Number(row[variable.name])).filter(Number.isFinite); const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; return `${variable.name}: mean ${mean.toFixed(2)}, n=${values.length}` }).join(' · ') || 'No numeric columns available for a descriptive summary.'
}

function DatasetPreview({ dataset }: { dataset: Dataset }) {
  const columns = dataset.variables.slice(0, 5).map((variable) => variable.name)
  return <div className="dashboard-data-preview"><p className="muted">Showing {Math.min(5, dataset.rows.length)} of {dataset.rows.length} rows</p><div className="quality-table-wrap"><table className="quality-table"><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{dataset.rows.slice(0, 5).map((row, index) => <tr key={index}>{columns.map((column) => <td key={column}>{String(row[column] ?? '—')}</td>)}</tr>)}</tbody></table></div></div>
}

function SqlWidget({ dataset, widget }: { dataset: Dataset; widget: Extract<DashboardWidget, { type: 'sql' }> }) {
  const result = useMemo<SqlResult | null>(() => { try { return executeSimpleSql(dataset, widget.sql) } catch { return null } }, [dataset, widget.sql])
  if (!result) return <p className="muted">Saved SQL could not be evaluated against this dataset.</p>
  return <div className="dashboard-sql-result"><p className="muted">{result.rows.length} rows · {widget.sql}</p><div className="quality-table-wrap"><table className="quality-table"><thead><tr>{result.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{result.rows.slice(0, 8).map((row, index) => <tr key={index}>{result.columns.map((column) => <td key={column}>{String(row[column] ?? '—')}</td>)}</tr>)}</tbody></table></div></div>
}

export function DashboardWorkspace() {
  const { dataset, xVar, yVar, groupVar, labelVar, setActiveTab } = useAppStore(useShallow((state) => ({ dataset: state.dataset, xVar: state.xVar, yVar: state.yVar, groupVar: state.groupVar, labelVar: state.labelVar, setActiveTab: state.setActiveTab })))
  const chart = { xVar, yVar, groupVar, labelVar }
  const [title, setTitle] = useState('Dataset overview dashboard')
  const [description, setDescription] = useState('A concise summary of the current working dataset.')
  const [widgets, setWidgets] = useState<DashboardLayoutItem[]>(() => defaultWidgets(useAppStore.getState().dataset))
  const [hasCustomLayout, setHasCustomLayout] = useState(false)
  const [saved, setSaved] = useState(false)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const visibleWidgets = hasCustomLayout ? widgets : defaultWidgets(dataset)
  const sqlHistory = readSqlHistory()
  const dashboard = useMemo<DashboardDocument>(() => ({ id: 'dashboard-1', title, description, layout: visibleWidgets }), [description, title, visibleWidgets])
  const commitLayout = (next: DashboardLayoutItem[]) => { setHasCustomLayout(true); setWidgets(next) }
  const addWidget = (widget: DashboardWidget) => commitLayout([...visibleWidgets, { id: `widget-${Date.now()}`, x: visibleWidgets.length % 3, y: Math.floor(visibleWidgets.length / 3), width: 1, height: 1, widget }])
  const remove = (id: string) => commitLayout(visibleWidgets.filter((item) => item.id !== id))
  const resize = (id: string, delta: number) => commitLayout(visibleWidgets.map((item) => item.id === id ? { ...item, width: Math.max(1, Math.min(3, item.width + delta)) } : item))
  const drop = (targetId: string) => { if (!draggedId || draggedId === targetId) return; const from = visibleWidgets.findIndex((item) => item.id === draggedId); const to = visibleWidgets.findIndex((item) => item.id === targetId); const next = [...visibleWidgets]; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); commitLayout(next); setDraggedId(null) }
  const finding = dataset ? getChurnInsight(calculateChurnSummary(dataset)) : ''
  return <main className="workspace communication-workspace dashboard-workspace">
    <header className="workspace-heading"><div><p className="eyebrow">Dashboard builder</p><h1>Communicate the signal</h1><p>Compose a compact, reusable summary from the current working dataset.</p></div><span className="workspace-badge">{visibleWidgets.length} widgets</span></header>
    <section className="communication-toolbar"><label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>Description<input value={description} onChange={(event) => setDescription(event.target.value)} /></label><div className="communication-actions"><button className="button" onClick={() => addWidget({ type: 'kpi', title: 'New KPI', value: '—' })}><Plus size={14} /> KPI</button><button className="button" onClick={() => addWidget(currentChart(dataset, chart))} disabled={!dataset}><BarChart3 size={14} /> Current chart</button><button className="button" onClick={() => addWidget({ type: 'table', title: 'Data preview', sourceId: 'working-dataset' })} disabled={!dataset}><Table2 size={14} /> Table</button><button className="button" onClick={() => addWidget({ type: 'analysis', title: 'Current analysis', analysisRunId: 'current-analysis' })} disabled={!dataset}><BarChart3 size={14} /> Analysis</button><button className="button" onClick={() => addWidget({ type: 'text', title: 'Finding', markdown: finding || 'Add an evidence-based finding.' })}><Type size={14} /> Finding</button><button className="button" onClick={() => { const savedQuery = sqlHistory[0]; if (savedQuery) addWidget({ type: 'sql', title: savedQuery.name, sql: savedQuery.sql, queryId: savedQuery.id }) }} disabled={!sqlHistory.length}><Database size={14} /> SQL result</button></div></section>
    <section className="dashboard-grid" aria-label="Dashboard preview">
      {visibleWidgets.map((item) => <article className="dashboard-widget" key={item.id} draggable onDragStart={() => setDraggedId(item.id)} onDragOver={(event) => event.preventDefault()} onDrop={() => drop(item.id)} style={{ gridColumn: `span ${Math.max(1, Math.min(3, item.width))}` }}>
        <div className="widget-controls"><button className="widget-drag" aria-label={`Drag ${item.widget.title}`} title="Drag to reorder"><GripVertical size={14} /></button><button className="widget-size" onClick={() => resize(item.id, -1)} aria-label={`Make ${item.widget.title} narrower`}><ChevronDown size={13} /></button><button className="widget-size" onClick={() => resize(item.id, 1)} aria-label={`Make ${item.widget.title} wider`}><ChevronUp size={13} /></button><button className="widget-remove" onClick={() => remove(item.id)} aria-label={`Remove ${item.widget.title}`}><X size={13} /></button></div>
        {item.widget.type === 'kpi' && <><span className="widget-label">{item.widget.title}</span><strong className="widget-value">{item.widget.value}</strong></>}
        {item.widget.type === 'text' && <><h2>{item.widget.title}</h2><p>{item.widget.markdown}</p></>}
        {item.widget.type === 'analysis' && <><h2>{item.widget.title}</h2><p>{dataset ? analysisSummary(dataset) : 'Load a dataset to calculate descriptive statistics.'}</p><button className="widget-source-action" onClick={() => setActiveTab('analysis')}>Open in Analysis</button></>}
        {item.widget.type === 'chart' && <><h2>{item.widget.title}</h2>{dataset ? <><LazyPlot data={chartData(dataset, item.widget)} layout={{ autosize: true, height: 230, margin: { l: 42, r: 12, t: 12, b: 38 }, legend: { orientation: 'h' } }} config={{ responsive: true, displaylogo: false }} useResizeHandler style={{ width: '100%', height: '230px' }} /><button className="widget-source-action" onClick={() => setActiveTab('chart')}>Open in Chart</button></> : <div className="widget-placeholder"><BarChart3 size={22} /> Load a dataset to chart</div>}</>}
        {item.widget.type === 'table' && <><h2>{item.widget.title}</h2>{dataset ? <DatasetPreview dataset={dataset} /> : <div className="widget-placeholder"><Table2 size={22} /> Load a dataset to preview</div>}</>}
        {item.widget.type === 'sql' && <><h2>{item.widget.title}</h2>{dataset ? <SqlWidget dataset={dataset} widget={item.widget} /> : <p className="muted">Load the source dataset to show this saved result.</p>}<button className="widget-source-action" onClick={() => setActiveTab('sql')}>Open in SQL</button></>}
      </article>)}
    </section>
    <div className="communication-footer"><button className="button primary" onClick={() => { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(dashboard)); setSaved(true) }}><Save size={14} /> Save dashboard</button><button className="button" onClick={() => downloadHtml('scatterlab-dashboard.html', renderDashboardHtml(dashboard))}><Download size={14} /> Export HTML</button><button className="button" onClick={() => window.print()}><Printer size={14} /> Print</button>{saved && <span className="save-status">Saved locally</span>}</div>
  </main>
}
