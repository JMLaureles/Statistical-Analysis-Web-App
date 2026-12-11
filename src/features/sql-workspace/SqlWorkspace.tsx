import { Play, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAppStore } from '../../store'
import { executeSimpleSql, type SqlResult } from './simpleSql'
import type { SqlQuery } from '../../domain/projects/types'

const starterQuery = 'SELECT Churn, COUNT(*) AS customers, AVG("Support Tickets") AS avg_support_tickets FROM dataset GROUP BY Churn ORDER BY Churn'

export function SqlWorkspace() {
  const dataset = useAppStore((state) => state.dataset)
  const [query, setQuery] = useState(starterQuery)
  const [result, setResult] = useState<SqlResult | null>(null)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<SqlQuery[]>(() => { try { return JSON.parse(window.localStorage.getItem('scatterlab.sql.history') ?? '[]') as SqlQuery[] } catch { return [] } })
  const run = () => { try { setResult(dataset ? executeSimpleSql(dataset, query) : null); setError(''); const now = new Date().toISOString(); const next = [{ id: `query-${Date.now()}`, name: `Query ${history.length + 1}`, sql: query, createdAt: now, updatedAt: now }, ...history.filter((item) => item.sql !== query)].slice(0, 20); setHistory(next); window.localStorage.setItem('scatterlab.sql.history', JSON.stringify(next)) } catch (cause) { setResult(null); setError(cause instanceof Error ? cause.message : 'Could not execute query.') } }
  const loadQuery = (id: string) => { const saved = history.find((item) => item.id === id); if (saved) { setQuery(saved.sql); setResult(null); setError('') } }
  const example = useMemo(() => dataset ? `SELECT * FROM dataset LIMIT ${Math.min(10, dataset.rows.length)}` : 'SELECT * FROM dataset LIMIT 10', [dataset])
  return <main className="workspace sql-workspace">
    <header className="workspace-heading"><div><p className="eyebrow">Local SQL workspace</p><h1>Query your working dataset</h1><p>Run a transparent, browser-local SQL subset against the current rows. Nothing is uploaded.</p></div><span className="workspace-badge">{dataset?.rows.length ?? 0} rows</span></header>
    <section className="sql-editor-card"><label htmlFor="sql-query">SQL query</label><textarea id="sql-query" className="sql-editor" value={query} onChange={(event) => setQuery(event.target.value)} spellCheck={false} /><div className="case-study-actions"><button className="button primary" onClick={run} disabled={!dataset}><Play size={14} /> Run and save</button><button className="button" onClick={() => { setQuery(example); setResult(null); setError('') }}><RotateCcw size={14} /> Example</button></div><p className="sql-help">Supported: SELECT, WHERE, GROUP BY, COUNT, AVG, SUM, ORDER BY, LIMIT. Use quotes around column names with spaces.</p>{error && <div className="app-error" role="alert">{error}</div>}{history.length > 0 && <label className="sql-history-label" htmlFor="sql-history">Saved query history<select id="sql-history" defaultValue="" onChange={(event) => loadQuery(event.target.value)}><option value="">Choose a saved query</option>{history.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}</section>
    {result && <section className="sql-results" aria-label="SQL results"><h2>Results <span>{result.rows.length} rows</span></h2><div className="quality-table-wrap"><table className="quality-table"><thead><tr>{result.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{result.rows.map((row, index) => <tr key={index}>{result.columns.map((column) => <td key={column}>{String(row[column] ?? '—')}</td>)}</tr>)}</tbody></table></div></section>}
  </main>
}
