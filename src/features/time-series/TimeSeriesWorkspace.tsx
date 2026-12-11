import { Activity, TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { useAppStore } from '../../store'
import { addRollingMetrics, buildTimeSeries, detectAnomalies, forecastMovingAverage } from './timeSeries'

export function TimeSeriesWorkspace() {
  const dataset = useAppStore((state) => state.dataset)
  const dateColumns = dataset?.variables.filter((variable) => variable.type === 'text' || variable.name.toLowerCase().includes('date')).map((variable) => variable.name) ?? []
  const valueColumns = dataset?.variables.filter((variable) => variable.type === 'number').map((variable) => variable.name) ?? []
  const [dateColumn, setDateColumn] = useState('')
  const [valueColumn, setValueColumn] = useState('')
  const [windowSize, setWindowSize] = useState(3)
  const [horizon, setHorizon] = useState(3)
  const [threshold, setThreshold] = useState(2)
  const selectedDate = dateColumn || dateColumns[0] || ''
  const selectedValue = valueColumn || valueColumns[0] || ''
  const points = dataset && selectedDate && selectedValue ? detectAnomalies(addRollingMetrics(buildTimeSeries(dataset, selectedDate, selectedValue), windowSize), threshold) : []
  const forecast = forecastMovingAverage(points, horizon, windowSize)
  return <main className="workspace time-series-workspace">
    <header className="workspace-heading"><div><p className="eyebrow">Time-series analysis</p><h1>Find trends and unusual periods</h1><p>Choose a date and numeric measure to calculate rolling metrics, flag anomalies, and create a transparent moving-average baseline forecast.</p></div><span className="workspace-badge">{points.length} points</span></header>
    {!dataset ? <section className="empty-state"><h2>Load a dataset first</h2><p>Import time-indexed data or start a project before running time-series analysis.</p></section> : <>
      <section className="time-series-controls"><label>Date column<select value={selectedDate} onChange={(event) => setDateColumn(event.target.value)}>{dateColumns.map((column) => <option key={column} value={column}>{column}</option>)}</select></label><label>Measure<select value={selectedValue} onChange={(event) => setValueColumn(event.target.value)}>{valueColumns.map((column) => <option key={column} value={column}>{column}</option>)}</select></label><label>Rolling window<input type="number" min="1" max="100" value={windowSize} onChange={(event) => setWindowSize(Number(event.target.value))} /></label><label>Anomaly threshold<input type="number" min="0.5" max="10" step="0.5" value={threshold} onChange={(event) => setThreshold(Number(event.target.value))} /></label><label>Forecast horizon<input type="number" min="0" max="100" value={horizon} onChange={(event) => setHorizon(Number(event.target.value))} /></label></section>
      {points.length === 0 ? <section className="empty-state"><h2>No valid time-series points</h2><p>Check that the selected date column contains parseable dates and the measure contains numbers.</p></section> : <div className="time-series-results"><section className="time-series-card"><h2><Activity size={16} /> Observed series</h2><div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Date</th><th>Value</th><th>Rolling mean</th><th>Rolling std. dev.</th><th>Status</th></tr></thead><tbody>{points.map((point) => <tr key={point.timestamp}><td>{point.date}</td><td>{point.value.toFixed(2)}</td><td>{point.rollingMean?.toFixed(2)}</td><td>{point.rollingStdDev?.toFixed(2)}</td><td>{point.anomaly ? <strong className="anomaly-label">Anomaly</strong> : 'Normal'}</td></tr>)}</tbody></table></div></section><section className="time-series-card"><h2><TrendingUp size={16} /> Baseline forecast</h2><p className="time-series-note">Recursive moving-average forecast; useful as a transparent baseline, not a production forecasting model.</p><div className="quality-table-wrap"><table className="quality-table"><thead><tr><th>Forecast date</th><th>Expected value</th></tr></thead><tbody>{forecast.map((point) => <tr key={point.timestamp}><td>{point.date}</td><td>{point.value.toFixed(2)}</td></tr>)}</tbody></table></div></section></div>}
    </>}
  </main>
}
