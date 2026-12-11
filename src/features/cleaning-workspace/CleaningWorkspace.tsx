import { Check, RotateCcw, Trash2, WandSparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store'
import type { TransformationStep } from '../../domain/transformations/types'
import { profileDataset } from '../../domain/datasets/dataQuality'

function makeStep(type: TransformationStep['type'], label: string, parameters: Record<string, unknown>): TransformationStep {
  return { id: `${type}-${Date.now()}`, type, label, parameters, enabled: true, createdAt: new Date().toISOString() }
}

export function CleaningWorkspace() {
  const state = useAppStore(useShallow((store) => ({ dataset: store.dataset, rawDataset: store.rawDataset, transformations: store.transformations, apply: store.applyTransformation, setSteps: store.setTransformations, replay: store.replayTransformations, reset: store.resetWorkingDataset })))
  const [column, setColumn] = useState('')
  const [fillValue, setFillValue] = useState('Unknown')
  const [fillStrategy, setFillStrategy] = useState<'value' | 'mean' | 'median' | 'mode'>('value')
  const [filterValue, setFilterValue] = useState('')
  const [rename, setRename] = useState('')
  const [dataType, setDataType] = useState<'number' | 'category' | 'text'>('text')
  const [casing, setCasing] = useState<'lower' | 'upper'>('lower')
  const [filterOperator, setFilterOperator] = useState<'contains' | 'equals' | 'gt' | 'lt'>('equals')
  const quality = useMemo(() => state.dataset ? profileDataset(state.dataset) : null, [state.dataset])
  const columns = state.dataset?.variables ?? []
  const selectedColumn = column || columns[0]?.name || ''
  const add = (step: TransformationStep) => state.apply(step)
  const toggle = (id: string) => { state.setSteps(state.transformations.map((step) => step.id === id ? { ...step, enabled: !step.enabled } : step)); window.setTimeout(state.replay, 0) }
  const fillLabel = fillStrategy === 'value' ? `Fill missing ${selectedColumn}` : `${fillStrategy[0].toUpperCase()}${fillStrategy.slice(1)}-fill ${selectedColumn}`

  return <main className="workspace cleaning-workspace">
    <header className="workspace-heading"><div><p className="eyebrow">Data preparation</p><h1>Clean and transform your data</h1><p>Every change is recorded as a replayable transformation. Review the quality profile before deciding what to change.</p></div><span className="workspace-badge">{state.transformations.length} steps</span></header>
    {!state.dataset ? <section className="empty-state"><h2>Load a dataset first</h2><p>Import a CSV or Excel file, or start the Customer Churn case study.</p></section> : <div className="cleaning-layout">
      <section className="cleaning-panel"><h2>Cleaning actions</h2><label>Column<select value={selectedColumn} onChange={(event) => setColumn(event.target.value)}>{columns.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
        <label>Fill missing values<select value={fillStrategy} onChange={(event) => setFillStrategy(event.target.value as typeof fillStrategy)}><option value="value">Use a value</option><option value="mean">Mean (numeric)</option><option value="median">Median (numeric)</option><option value="mode">Most common value</option></select>{fillStrategy === 'value' && <input value={fillValue} onChange={(event) => setFillValue(event.target.value)} placeholder="Replacement value" />}<button className="button" onClick={() => add(makeStep('fill-missing', fillLabel, { column: selectedColumn, strategy: fillStrategy, value: fillValue }))}><WandSparkles size={14} /> Apply fill</button></label>
        <label>Change column type<select value={dataType} onChange={(event) => setDataType(event.target.value as typeof dataType)}><option value="number">Number</option><option value="category">Category</option><option value="text">Text</option></select><button className="button" onClick={() => add(makeStep('change-type', `Change ${selectedColumn} type`, { column: selectedColumn, dataType }))}><Check size={14} /> Apply type</button></label>
        <label>Trim text whitespace<button className="button" onClick={() => add(makeStep('trim-text', `Trim ${selectedColumn}`, { column: selectedColumn }))}>Trim selected column</button></label>
        <label>Normalize category casing<select value={casing} onChange={(event) => setCasing(event.target.value as typeof casing)}><option value="lower">lowercase</option><option value="upper">UPPERCASE</option></select><button className="button" onClick={() => add(makeStep('normalize-category', `Normalize ${selectedColumn}`, { column: selectedColumn, casing }))}>Normalize values</button></label>
        <label>Filter rows<input value={filterValue} onChange={(event) => setFilterValue(event.target.value)} placeholder="Filter value" /><select value={filterOperator} onChange={(event) => setFilterOperator(event.target.value as typeof filterOperator)}><option value="equals">Equals</option><option value="contains">Contains</option><option value="gt">Greater than</option><option value="lt">Less than</option></select><button className="button" onClick={() => add(makeStep('filter-rows', `Filter ${selectedColumn}`, { filter: { field: selectedColumn, operator: filterOperator, value: filterValue } }))}>Apply filter</button></label>
        <label>Drop rows missing selected column<button className="button" onClick={() => add(makeStep('drop-missing-rows', `Drop missing ${selectedColumn}`, { column: selectedColumn }))}>Drop incomplete rows</button></label>
        <label>Rename selected column<input value={rename} onChange={(event) => setRename(event.target.value)} placeholder="New column name" /><button className="button" disabled={!rename.trim()} onClick={() => { add(makeStep('rename-column', `Rename ${selectedColumn}`, { column: selectedColumn, newName: rename.trim() })); setRename('') }}><Check size={14} /> Apply rename</button></label>
        <button className="button danger" onClick={() => add(makeStep('remove-duplicates', 'Remove duplicate rows', { columns: columns.map((item) => item.name) }))}><Trash2 size={14} /> Remove duplicates</button><button className="button danger" onClick={() => add(makeStep('remove-columns', `Remove ${selectedColumn}`, { columns: [selectedColumn] }))}>Remove selected column</button><button className="button" onClick={state.reset}><RotateCcw size={14} /> Reset to raw data</button>
      </section>
      <section className="cleaning-panel"><div className="cleaning-heading"><div><h2>Transformation history</h2><p>{state.rawDataset?.rows.length ?? 0} raw rows → {state.dataset.rows.length} working rows</p></div></div>{state.transformations.length === 0 ? <p className="empty-copy">No transformations yet. Choose an action to create the first replayable step.</p> : <ol className="transformation-history">{state.transformations.map((step, index) => <li key={step.id}><label><input type="checkbox" checked={step.enabled} onChange={() => toggle(step.id)} /><span><strong>{index + 1}. {step.label}</strong><small>{step.type} · {step.enabled ? 'enabled' : 'disabled'}</small></span></label></li>)}</ol>}</section>
      {quality && <section className="cleaning-panel cleaning-quality"><h2>Current quality profile</h2><div className="quality-summary"><div><strong>{quality.rowCount}</strong><span>Rows</span></div><div><strong>{quality.columnCount}</strong><span>Columns</span></div><div className={quality.missingCells ? 'attention' : ''}><strong>{quality.missingCells}</strong><span>Missing cells</span></div><div className={quality.duplicateRows ? 'attention' : ''}><strong>{quality.duplicateRows}</strong><span>Duplicate rows</span></div><div className={quality.blankRows ? 'attention' : ''}><strong>{quality.blankRows}</strong><span>Blank rows</span></div><div className={quality.invalidNumberCells ? 'attention' : ''}><strong>{quality.invalidNumberCells}</strong><span>Invalid numbers</span></div></div><p className="cleaning-quality-note">{quality.constantColumns.length ? `Review constant columns: ${quality.constantColumns.join(', ')}.` : 'No constant columns detected.'}</p></section>}
    </div>}
  </main>
}
