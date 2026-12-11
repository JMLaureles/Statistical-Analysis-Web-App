import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Check, ChevronDown, FileSpreadsheet, RotateCcw, Search, Trash2, WandSparkles } from 'lucide-react'
import { useAppStore } from '../../store'
import { profileDataset } from '../../domain/datasets/dataQuality'
import type { TransformationStep } from '../../domain/transformations/types'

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
  const activeTab = useAppStore((store) => store.activeTab)
  const dataset = useAppStore((store) => store.dataset)
  const [search, setSearch] = useState('')
  if (activeTab === 'spreadsheet') return <CleaningSidebar />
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

function makeCleaningStep(type: TransformationStep['type'], label: string, parameters: Record<string, unknown>): TransformationStep {
  return { id: `${type}-${Date.now()}`, type, label, parameters, enabled: true, createdAt: new Date().toISOString() }
}

function CleaningSidebar() {
  const state = useAppStore(useShallow((store) => ({
    dataset: store.dataset,
    rawDataset: store.rawDataset,
    transformations: store.transformations,
    apply: store.applyTransformation,
    setSteps: store.setTransformations,
    replay: store.replayTransformations,
    reset: store.resetWorkingDataset,
  })))
  const [column, setColumn] = useState('')
  const [fillValue, setFillValue] = useState('Unknown')
  const [fillStrategy, setFillStrategy] = useState<'value' | 'mean' | 'median' | 'mode'>('value')
  const [replaceFrom, setReplaceFrom] = useState('-')
  const [replaceTo, setReplaceTo] = useState('')
  const [casing, setCasing] = useState<'lower' | 'upper'>('lower')
  const columns = state.dataset?.variables ?? []
  const selectedColumn = column || columns[0]?.name || ''
  const quality = useMemo(() => state.dataset ? profileDataset(state.dataset) : null, [state.dataset])
  const add = (step: TransformationStep) => state.apply(step)
  const toggle = (id: string) => { state.setSteps(state.transformations.map((step) => step.id === id ? { ...step, enabled: !step.enabled } : step)); window.setTimeout(state.replay, 0) }
  if (!state.dataset) return <aside className="sidebar"><section className="panel-section"><div className="section-heading"><span>Cleaning</span></div><p className="muted">Load a dataset to clean it beside the spreadsheet.</p></section></aside>
  return <aside className="sidebar cleaning-sidebar">
    <section className="panel-section"><div className="section-heading"><span>Cleaning</span><WandSparkles size={14} /></div><p className="sidebar-help">Changes are replayable and can be disabled from the history below.</p><label>Selected column<select value={selectedColumn} onChange={(event) => setColumn(event.target.value)}>{columns.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label></section>
    <section className="panel-section"><div className="section-heading"><span>Missing values</span></div><label>Strategy<select value={fillStrategy} onChange={(event) => setFillStrategy(event.target.value as typeof fillStrategy)}><option value="value">Use a value</option><option value="mean">Mean</option><option value="median">Median</option><option value="mode">Most common</option></select></label>{fillStrategy === 'value' && <label>Replacement<input value={fillValue} onChange={(event) => setFillValue(event.target.value)} /></label>}<button className="button primary" onClick={() => add(makeCleaningStep('fill-missing', `Fill missing ${selectedColumn}`, { column: selectedColumn, strategy: fillStrategy, value: fillValue }))}><Check size={13} /> Apply fill</button><button className="button" onClick={() => add(makeCleaningStep('drop-missing-rows', `Drop missing ${selectedColumn}`, { column: selectedColumn }))}>Drop incomplete rows</button></section>
    <section className="panel-section"><div className="section-heading"><span>Replace placeholders</span></div><p className="sidebar-help">Convert values such as <code>-</code> into blanks or a standard label.</p><label>Find value<input value={replaceFrom} onChange={(event) => setReplaceFrom(event.target.value)} placeholder="-" /></label><label>Replace with<input value={replaceTo} onChange={(event) => setReplaceTo(event.target.value)} placeholder="Leave blank for missing" /></label><button className="button primary" onClick={() => add(makeCleaningStep('replace-values', `Replace ${replaceFrom || 'blank'} in ${selectedColumn}`, { column: selectedColumn, fromValue: replaceFrom, toValue: replaceTo }))}><Check size={13} /> Replace value</button></section>
    <section className="panel-section"><div className="section-heading"><span>Standardize</span></div><button className="button" onClick={() => add(makeCleaningStep('trim-text', `Trim ${selectedColumn}`, { column: selectedColumn }))}>Trim whitespace</button><label>Category casing<select value={casing} onChange={(event) => setCasing(event.target.value as typeof casing)}><option value="lower">lowercase</option><option value="upper">UPPERCASE</option></select></label><button className="button" onClick={() => add(makeCleaningStep('normalize-category', `Normalize ${selectedColumn}`, { column: selectedColumn, casing }))}>Normalize category</button><button className="button danger" onClick={() => add(makeCleaningStep('remove-duplicates', 'Remove duplicate rows', { columns: columns.map((item) => item.name) }))}><Trash2 size={13} /> Remove duplicates</button></section>
    {quality && <section className="panel-section cleaning-sidebar-quality"><div className="section-heading"><span>Quality checks</span></div><div className="stats-grid"><div className={quality.missingCells ? 'attention' : ''}><strong>{quality.missingCells}</strong><span>Missing</span></div><div className={quality.duplicateRows ? 'attention' : ''}><strong>{quality.duplicateRows}</strong><span>Duplicates</span></div><div className={quality.invalidNumberCells ? 'attention' : ''}><strong>{quality.invalidNumberCells}</strong><span>Invalid numbers</span></div></div>{quality.blankRows > 0 && <p className="sidebar-warning">{quality.blankRows} blank row(s) detected.</p>}{quality.constantColumns.length > 0 && <p className="sidebar-warning">Constant: {quality.constantColumns.join(', ')}</p>}</section>}
    <section className="panel-section"><div className="section-heading"><span>History</span><span className="count">{state.transformations.length}</span></div>{state.transformations.length === 0 ? <p className="muted">No transformations yet.</p> : <ol className="sidebar-transformation-history">{state.transformations.map((step, index) => <li key={step.id}><label><input type="checkbox" checked={step.enabled} onChange={() => toggle(step.id)} /><span>{index + 1}. {step.label}</span></label></li>)}</ol>}<p className="sidebar-help">{state.rawDataset?.rows.length ?? 0} raw rows → {state.dataset.rows.length} working rows</p><button className="button" onClick={state.reset}><RotateCcw size={13} /> Reset to raw</button></section>
  </aside>
}
