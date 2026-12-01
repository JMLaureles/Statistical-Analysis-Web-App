import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ChevronDown, FileSpreadsheet, Search } from 'lucide-react'
import { useAppStore } from '../../store'

function VariableAssignment() {
  const state = useAppStore(useShallow((store) => ({
    dataset: store.dataset,
    xVar: store.xVar,
    yVar: store.yVar,
    groupVar: store.groupVar,
    labelVar: store.labelVar,
    sizeVar: store.sizeVar,
    shapeVar: store.shapeVar,
    setXVar: store.setXVar,
    setYVar: store.setYVar,
    setGroupVar: store.setGroupVar,
    setLabelVar: store.setLabelVar,
    setSizeVar: store.setSizeVar,
    setShapeVar: store.setShapeVar,
  })))
  const variables = state.dataset?.variables ?? []
  const numeric = variables.filter((variable) => variable.type === 'number')
  const categorical = variables.filter((variable) => variable.type === 'category')
  const options = (items: typeof variables, includeEmpty = false) => (
    <>
      {includeEmpty && <option value="">None</option>}
      {items.map((variable) => <option key={variable.name} value={variable.name}>{variable.name}</option>)}
    </>
  )
  return (
    <section className="panel-section">
      <div className="section-heading"><span>Chart variables</span></div>
      <label>X-axis<select value={state.xVar} onChange={(event) => state.setXVar(event.target.value)}><option value="">Select variable</option>{options(numeric)}</select></label>
      <label>Y-axis<select value={state.yVar} onChange={(event) => state.setYVar(event.target.value)}><option value="">Select variable</option>{options(numeric)}</select></label>
      <label>Group / color<select value={state.groupVar} onChange={(event) => state.setGroupVar(event.target.value)}><option value="">None</option>{options(categorical)}</select></label>
      <label>Label<select value={state.labelVar} onChange={(event) => state.setLabelVar(event.target.value)}><option value="">None</option>{options(variables)}</select></label>
      <label>Size<select value={state.sizeVar} onChange={(event) => state.setSizeVar(event.target.value)}>{options(numeric, true)}</select></label>
      <label>Shape<select value={state.shapeVar} onChange={(event) => state.setShapeVar(event.target.value)}>{options(categorical, true)}</select></label>
    </section>
  )
}

export function AppSidebar() {
  const dataset = useAppStore((store) => store.dataset)
  const [search, setSearch] = useState('')
  const variables = dataset?.variables.filter((variable) => variable.name.toLowerCase().includes(search.toLowerCase())) ?? []
  const missing = dataset?.variables.reduce((total, variable) => total + variable.missing, 0) ?? 0
  return (
    <aside className="sidebar">
      <section className="panel-section dataset-summary">
        <div className="section-heading"><span>Data</span><ChevronDown size={14} /></div>
        {dataset ? (
          <>
            <div className="dataset-name"><FileSpreadsheet size={15} /><span>{dataset.name}</span></div>
            <div className="stats-grid">
              <div><strong>{dataset.rows.length.toLocaleString()}</strong><span>Observations</span></div>
              <div><strong>{dataset.variables.length}</strong><span>Variables</span></div>
              <div><strong>{missing}</strong><span>Missing</span></div>
            </div>
          </>
        ) : <p className="muted">No dataset loaded</p>}
      </section>
      <section className="panel-section variables-section">
        <div className="section-heading"><span>Variables</span><span className="count">{variables.length}</span></div>
        <div className="search-box"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search variables" /></div>
        <div className="variable-list">
          {variables.map((variable) => (
            <div className="variable-row" key={variable.name}>
              <span className={`type-icon ${variable.type}`}>{variable.type === 'number' ? '#' : variable.type === 'category' ? 'Aa' : 'T'}</span>
              <span className="variable-name">{variable.name}</span>
              <span className="variable-type">{variable.type}</span>
            </div>
          ))}
        </div>
      </section>
      <VariableAssignment />
    </aside>
  )
}
