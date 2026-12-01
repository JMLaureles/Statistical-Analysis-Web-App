import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react'
import Papa from 'papaparse'
import { useShallow } from 'zustand/react/shallow'
import {
  BarChart3, ChevronDown, ClipboardPaste, Download, Eye, EyeOff,
  FileSpreadsheet, Filter, FolderOpen, RotateCcw,
  Search, Settings, Undo2, Redo2, X,
} from 'lucide-react'
import { useAppStore } from './store'
import type { DataFilter, Dataset } from './types'
import { getGroupColor, naturalCompare, scalePointSizes, sortRowIndices, type SortDirection } from './utils/chart'
import { createBlankDataset, getFilteredRowIndices, isMissing, parseClipboard, parseCSV, parseExcel, serializeCsv } from './utils/data'
import './App.css'

const shapes = ['circle', 'square', 'diamond', 'triangle-up', 'cross', 'star']
type SpreadsheetContextTarget = { kind: 'row'; row: number } | { kind: 'column'; column: number }
type SpreadsheetContextMenuState = { x: number; y: number; target: SpreadsheetContextTarget }
type PlotDragMode = Exclude<Plotly.Layout['dragmode'], false | undefined> | 'eraseshape'
type AxisRange = [number, number]
type PlotGraph = HTMLElement & { _fullLayout: { xaxis: { range: AxisRange }; yaxis: { range: AxisRange }; dragmode?: Plotly.Layout['dragmode'] } }
type PlotSelectionOutline = {
  type: 'rect' | 'path'
  xref?: string
  yref?: string
  x0?: number
  x1?: number
  y0?: number
  y1?: number
  path?: string
  line?: { color?: string; width?: number; dash?: string }
  fillcolor?: string
  opacity?: number
}
function getSpreadsheetCellCoordinates(target: EventTarget): { row: number; column: number } | null {
  if (!(target instanceof HTMLElement)) return null
  const cell = target.closest<HTMLElement>('[data-cell-row][data-cell-column]')
  if (!cell) return null
  return { row: Number(cell.dataset.cellRow), column: Number(cell.dataset.cellColumn) }
}

const Plot = lazy(async () => {
  const [factoryModule, plotlyModule] = await Promise.all([
    import('react-plotly.js/factory'),
    import('plotly.js-gl2d-dist-min'),
  ])
  return { default: factoryModule.default(plotlyModule.default) }
})
const plotConfig = {
  responsive: true,
  scrollZoom: true,
  displaylogo: false,
  modeBarButtonsToAdd: ['select2d', 'lasso2d', 'drawline', 'drawrect', 'drawcircle', 'drawopenpath', 'drawclosedpath', 'eraseshape'],
  editSelection: true,
  edits: { shapePosition: true },
}
const plotStyle = { width: '100%', height: '100%' }

function ResizeHandle({
  orientation,
  value,
  direction = 1,
  onResize,
  onResizeEnd,
  label,
}: {
  orientation: 'vertical' | 'horizontal'
  value: number
  direction?: 1 | -1
  onResize: (value: number) => void
  onResizeEnd?: () => void
  label: string
}) {
  const drag = useRef<{ coordinate: number; value: number } | null>(null)
  const coordinate = orientation === 'vertical' ? 'clientX' : 'clientY'

  return (
    <div
      className={`resize-handle ${orientation}`}
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      onPointerDown={(event) => {
        drag.current = { coordinate: event[coordinate], value }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.value + direction * (event[coordinate] - drag.current.coordinate))
      }}
      onPointerUp={(event) => {
        drag.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        onResizeEnd?.()
      }}
      onKeyDown={(event) => {
        const negativeKey = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp'
        const positiveKey = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown'
        if (event.key === negativeKey || event.key === positiveKey) {
          event.preventDefault()
          const change = event.key === positiveKey ? 16 : -16
          onResize(value + direction * change)
        }
      }}
    />
  )
}

function ColumnResizeHandle({ width, onResize, onResizeEnd, label }: {
  width: number
  onResize: (width: number) => void
  onResizeEnd: () => void
  label: string
}) {
  const drag = useRef<{ coordinate: number; width: number } | null>(null)

  return (
    <div
      className="column-resize-handle"
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
        drag.current = { coordinate: event.clientX, width }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current) {
          onResize(Math.max(64, Math.min(640, drag.current.width + event.clientX - drag.current.coordinate)))
        }
      }}
      onPointerUp={(event) => {
        drag.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        onResizeEnd()
      }}
      onPointerCancel={() => {
        drag.current = null
        onResizeEnd()
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          event.stopPropagation()
          onResize(Math.max(64, Math.min(640, width + (event.key === 'ArrowRight' ? 16 : -16))))
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') onResizeEnd()
      }}
    />
  )
}

function Header({ onPaste, onImport, onExport, onUndo, onRedo, canUndo, canRedo }: {
  onPaste: () => void
  onImport: () => void
  onExport: () => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
}) {
  const dataset = useAppStore((state) => state.dataset)
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark"><BarChart3 size={18} /></div>
        <strong>ScatterLab</strong>
        <span className="project-name">{dataset?.name ?? 'Untitled project'}</span>
      </div>
      <div className="top-actions">
        <button className="icon-button" title="Undo" onClick={onUndo} disabled={!canUndo}><Undo2 size={16} /></button>
        <button className="icon-button" title="Redo" onClick={onRedo} disabled={!canRedo}><Redo2 size={16} /></button>
        <span className="divider" />
        <button className="button" onClick={onPaste}><ClipboardPaste size={16} /> Paste data</button>
        <button className="button" onClick={onImport}><FolderOpen size={16} /> Import</button>
        <button className="button primary" onClick={onExport} disabled={!dataset}><Download size={16} /> Export</button>
        <button className="icon-button" title="Settings"><Settings size={17} /></button>
      </div>
    </header>
  )
}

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

function Sidebar() {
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

function ScatterWorkspace({ controlsWidth, onControlsResize, dataset, filteredIndices }: {
  controlsWidth: number
  onControlsResize: (width: number) => void
  dataset: Dataset | null
  filteredIndices: number[]
}) {
  const state = useAppStore(useShallow((store) => ({
    xVar: store.xVar,
    yVar: store.yVar,
    groupVar: store.groupVar,
    labelVar: store.labelVar,
    sizeVar: store.sizeVar,
    shapeVar: store.shapeVar,
    filters: store.filters,
    highlightGroups: store.highlightGroups,
    hiddenGroups: store.hiddenGroups,
    chartSelectionRows: store.chartSelectionRows,
    chartDrawings: store.chartDrawings,
    groupPalette: store.groupPalette,
    focusedObservation: store.focusedObservation,
    opacity: store.opacity,
    pointSize: store.pointSize,
    markerBorder: store.markerBorder,
    setSelectedRows: store.setSelectedRows,
    setPointSize: store.setPointSize,
    setOpacity: store.setOpacity,
    setMarkerBorder: store.setMarkerBorder,
    setChartSelection: store.setChartSelection,
    setChartDrawings: store.setChartDrawings,
    setGroupPalette: store.setGroupPalette,
    setFocusedObservation: store.setFocusedObservation,
    finishHistoryGroup: store.finishHistoryGroup,
    toggleHiddenGroup: store.toggleHiddenGroup,
    toggleHighlightGroup: store.toggleHighlightGroup,
    showAllGroups: store.showAllGroups,
  })))
  const opacity = state.opacity
  const pointSize = state.pointSize
  const border = state.markerBorder
  const [resetRevision, setResetRevision] = useState(1)
  const [selectionRevision, setSelectionRevision] = useState(1)
  const [axisRanges, setAxisRanges] = useState<{ x: AxisRange | null; y: AxisRange | null }>({ x: null, y: null })
  const [selectionOutline, setSelectionOutline] = useState<PlotSelectionOutline[]>([])
  const [focusOverlayIndex, setFocusOverlayIndex] = useState<number | null>(null)
  const [selectedDetails, setSelectedDetails] = useState<{ rowIndex: number; group: string } | null>(null)
  const [dragMode, setDragMode] = useState<PlotDragMode>('pan')
  const [selectedDrawingIndex, setSelectedDrawingIndex] = useState<number | null>(null)
  const [eraseMode, setEraseMode] = useState(false)
  const plotRef = useRef<PlotGraph | null>(null)
  const axisIdentity = useRef({ dataset, xVar: state.xVar, yVar: state.yVar })
  const dragModeRef = useRef<PlotDragMode>(dragMode)
  const drawingHistoryTimer = useRef<number | null>(null)
  const focusOverlayTimer = useRef<number | null>(null)
  const autoPanPending = useRef(false)
  const focusAnimationRevision = useRef(0)
  const focusAnimationActive = useRef(false)
  const pendingFocusAnimation = useRef<{ revision: number; x: AxisRange; y: AxisRange } | null>(null)
  const chartSelectionRows = state.chartSelectionRows
  const setChartSelection = state.setChartSelection
  const clearChartSelection = useCallback((exitSelectionMode = false) => {
    if (exitSelectionMode) {
      dragModeRef.current = 'pan'
      setDragMode('pan')
    }
    if (chartSelectionRows !== null) setChartSelection(null)
    setSelectionOutline([])
    setSelectionRevision((revision) => revision + 1)
  }, [chartSelectionRows, setChartSelection])

  useEffect(() => {
    const reset = () => {
      setAxisRanges({ x: null, y: null })
      setResetRevision((revision) => revision + 1)
    }
    window.addEventListener('scatterlab-reset', reset)
    return () => window.removeEventListener('scatterlab-reset', reset)
  }, [])

  useEffect(() => {
    const previous = axisIdentity.current
    axisIdentity.current = { dataset, xVar: state.xVar, yVar: state.yVar }
    if (previous.dataset !== dataset || previous.xVar !== state.xVar || previous.yVar !== state.yVar) {
      setAxisRanges({ x: null, y: null })
      setResetRevision((revision) => revision + 1)
    }
  }, [dataset, state.xVar, state.yVar])

  useEffect(() => {
    const clearDetails = () => {
      setSelectedDetails(null)
      clearChartSelection(true)
    }
    window.addEventListener('scatterlab-clear-chart-selection', clearDetails)
    return () => window.removeEventListener('scatterlab-clear-chart-selection', clearDetails)
  }, [clearChartSelection])

  useEffect(() => {
    const focusedObservation = state.focusedObservation
    const setFocusedObservation = state.setFocusedObservation
    const clearFocusOutsideObservation = (event: PointerEvent) => {
      if (focusedObservation === null) return
      const target = event.target
      const row = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-observation-row]') : null
      if (row && Number(row.dataset.observationRow) === focusedObservation) return
      setFocusOverlayIndex(focusedObservation)
      setFocusedObservation(null)
    }
    document.addEventListener('pointerdown', clearFocusOutsideObservation)
    return () => document.removeEventListener('pointerdown', clearFocusOutsideObservation)
  }, [state.focusedObservation, state.setFocusedObservation])

  useEffect(() => () => {
    if (drawingHistoryTimer.current !== null) window.clearTimeout(drawingHistoryTimer.current)
    if (focusOverlayTimer.current !== null) window.clearTimeout(focusOverlayTimer.current)
  }, [])
  useEffect(() => {
    if (state.focusedObservation !== null || focusOverlayIndex === null) return
    focusOverlayTimer.current = window.setTimeout(() => {
      focusOverlayTimer.current = null
      setFocusOverlayIndex(null)
    }, 500)
    return () => {
      if (focusOverlayTimer.current !== null) window.clearTimeout(focusOverlayTimer.current)
      focusOverlayTimer.current = null
    }
  }, [state.focusedObservation, focusOverlayIndex])
  useEffect(() => {
    if (!autoPanPending.current || !plotRef.current || plotRef.current._fullLayout.dragmode === 'pan') return
    const panButton = plotRef.current.querySelector<HTMLElement>('.modebar-btn[data-title="Pan"]')
    if (panButton) panButton.click()
    else console.error('Could not switch the chart to pan mode after selection: Pan control is unavailable.')
  }, [selectionRevision])

  const groupedIndices = useMemo(() => {
    const groupsByName = new Map<string, number[]>()
    if (dataset) {
      for (const index of filteredIndices) {
        const row = dataset.rows[index]
        const name = state.groupVar ? String(row[state.groupVar] ?? 'Missing') : 'All observations'
        const indices = groupsByName.get(name)
        if (indices) indices.push(index)
        else groupsByName.set(name, [index])
      }
    }
    if (dataset && !state.groupVar && !groupsByName.has('All observations')) groupsByName.set('All observations', [])
    return groupsByName
  }, [dataset, filteredIndices, state.groupVar])

  const groups = useMemo(() => [...groupedIndices.keys()].sort(naturalCompare), [groupedIndices])
  const sizeByRow = useMemo(() => {
    if (!dataset || !state.sizeVar) return null
    return scalePointSizes(dataset.rows.map((row) => row[state.sizeVar]), 5, 22, pointSize)
  }, [dataset, pointSize, state.sizeVar])
  const hoverTextByRow = useMemo(() => {
    const textByRow = new Map<number, string>()
    if (!dataset || !state.xVar || !state.yVar) return textByRow
    const rowIndicesByCoordinate = new Map<string, number[]>()
    for (const index of filteredIndices) {
      const row = dataset.rows[index]
      const x = row[state.xVar]
      const y = row[state.yVar]
      if (typeof x !== 'number' || typeof y !== 'number') continue
      const key = `${x}\u0000${y}`
      const indices = rowIndicesByCoordinate.get(key)
      if (indices) indices.push(index)
      else rowIndicesByCoordinate.set(key, [index])
    }
    for (const indices of rowIndicesByCoordinate.values()) {
      const text = indices.map((index) => {
        const row = dataset.rows[index]
        const label = state.labelVar ? row[state.labelVar] : `Row ${dataset.sourceRowNumbers[index]}`
        return `${label} (Row ${dataset.sourceRowNumbers[index]})<br>${state.xVar}: ${row[state.xVar]}<br>${state.yVar}: ${row[state.yVar]}`
      }).join('<br><br>')
      for (const index of indices) textByRow.set(index, text)
    }
    return textByRow
  }, [dataset, filteredIndices, state.labelVar, state.xVar, state.yVar])

  const traces = useMemo(() => {
    if (!dataset || !state.xVar || !state.yVar) return []
    const selectedRows = state.chartSelectionRows === null ? null : new Set(state.chartSelectionRows)
    return groups.map((group, groupIndex) => {
      const points: { index: number; row: Record<string, unknown>; x: number; y: number }[] = []
      for (const index of groupedIndices.get(group) ?? []) {
        const row = dataset.rows[index]
        const x = row[state.xVar]
        const y = row[state.yVar]
        if (typeof x === 'number' && typeof y === 'number') points.push({ index, row, x, y })
      }
      const x = points.map((point) => point.x)
      const y = points.map((point) => point.y)
      const indices = points.map((point) => point.index)
      const markerSize = sizeByRow ? indices.map((index) => sizeByRow[index]) : pointSize
      const shapeValue = state.shapeVar ? shapes[groupIndex % shapes.length] : 'circle'
      const customdata = indices
      const isHighlighted = state.highlightGroups.length === 0 || state.highlightGroups.includes(group)
      return {
        name: group,
        type: state.focusedObservation === null ? 'scattergl' : 'scatter',
        mode: 'markers',
        x,
        y,
        customdata,
        selectedpoints: selectedRows === null
          ? null
          : indices.flatMap((rowIndex, pointIndex) => selectedRows.has(rowIndex) ? [pointIndex] : []),
        marker: {
          color: state.highlightGroups.length === 0 ? getGroupColor(state.groupPalette, groupIndex, groups.length) : (isHighlighted ? getGroupColor(state.groupPalette, groupIndex, groups.length) : '#cbd5e1'),
          opacity: points.map(() => state.focusedObservation === null
            ? (state.highlightGroups.length === 0 || isHighlighted ? opacity : 0.18)
            : 1),
          size: markerSize,
          symbol: shapeValue,
          line: border ? { color: '#ffffff', width: 0.8 } : undefined,
        },
        text: points.map(({ index, row }) => hoverTextByRow.get(index)
          ?? `Row ${dataset.sourceRowNumbers[index]}<br>${state.xVar}: ${row[state.xVar] ?? 'Missing'}<br>${state.yVar}: ${row[state.yVar] ?? 'Missing'}`),
        hovertemplate: '%{text}<extra></extra>',
      }
    }).filter((trace) => trace.x.length > 0)
  }, [dataset, groups, groupedIndices, hoverTextByRow, sizeByRow, state.chartSelectionRows, state.xVar, state.yVar, state.shapeVar, state.groupPalette, state.focusedObservation, state.highlightGroups, opacity, pointSize, border])

  const visibleTraces = useMemo(() => traces.filter((trace) => !state.hiddenGroups.includes(trace.name)), [traces, state.hiddenGroups])

  const spotlightAnnotations = useMemo(() => {
    const spotlightIndex = state.focusedObservation ?? focusOverlayIndex
    const row = spotlightIndex === null ? undefined : dataset?.rows[spotlightIndex]
    const x = row?.[state.xVar]
    const y = row?.[state.yVar]
    if (spotlightIndex === null || !row || typeof x !== 'number' || typeof y !== 'number') return []
    const group = state.groupVar ? String(row[state.groupVar] ?? 'Missing') : 'All observations'
    const groupIndex = Math.max(0, groups.indexOf(group))
    const color = state.highlightGroups.length > 0 && !state.highlightGroups.includes(group)
      ? '#cbd5e1'
      : getGroupColor(state.groupPalette, groupIndex, Math.max(groups.length, 1))
    const shape = state.shapeVar ? shapes[groupIndex % shapes.length] : 'circle'
    const glyph = { circle: '●', square: '■', diamond: '◆', 'triangle-up': '▲', cross: '+', star: '★' }[shape]
    const size = sizeByRow?.[spotlightIndex] ?? pointSize
    return [{
      x,
      y,
      xref: 'x' as const,
      yref: 'y' as const,
      text: glyph,
      showarrow: false,
      xanchor: 'center' as const,
      yanchor: 'middle' as const,
      font: { family: 'Arial, sans-serif', size: Math.max(10, Math.round(size * 1.5)), color },
    }]
  }, [dataset, focusOverlayIndex, groups, pointSize, sizeByRow, state.focusedObservation, state.groupPalette, state.groupVar, state.highlightGroups, state.shapeVar, state.xVar, state.yVar])

  useEffect(() => {
    const targetFocus = state.focusedObservation
    const animationRevision = ++focusAnimationRevision.current
    pendingFocusAnimation.current = null
    if (targetFocus === null) {
      focusAnimationActive.current = false
      return
    }
    const graph = plotRef.current
    if (!graph) return
    const row = dataset?.rows[targetFocus]
    const x = row?.[state.xVar]
    const y = row?.[state.yVar]
    if (typeof x !== 'number' || typeof y !== 'number') return
    const shiftRange = (range: AxisRange, target: number): AxisRange => {
      const shift = target - (range[0] + range[1]) / 2
      return [range[0] + shift, range[1] + shift]
    }
    const xRange = graph._fullLayout.xaxis.range
    const yRange = graph._fullLayout.yaxis.range
    if (xRange.length !== 2 || yRange.length !== 2) return
    const targetRanges = {
      x: shiftRange(xRange, x),
      y: shiftRange(yRange, y),
    }
    pendingFocusAnimation.current = { revision: animationRevision, x: targetRanges.x, y: targetRanges.y }
    return () => {
      if (animationRevision === focusAnimationRevision.current) {
        focusAnimationRevision.current += 1
        pendingFocusAnimation.current = null
        focusAnimationActive.current = false
      }
    }
  }, [state.focusedObservation, dataset, state.xVar, state.yVar])

  const findOverlaps = (rowIndex: number) => {
    if (!dataset || !state.xVar || !state.yVar) return []
    const row = dataset.rows[rowIndex]
    return filteredIndices.filter((index) => {
      const candidate = dataset.rows[index]
      return candidate[state.xVar] === row[state.xVar] && candidate[state.yVar] === row[state.yVar]
    })
  }
  const overlaps = selectedDetails ? findOverlaps(selectedDetails.rowIndex) : []
  const overlapPosition = selectedDetails ? overlaps.indexOf(selectedDetails.rowIndex) : -1
  const deleteDrawing = (index: number) => {
    if (index < 0 || index >= state.chartDrawings.length) return
    if (drawingHistoryTimer.current !== null) {
      window.clearTimeout(drawingHistoryTimer.current)
      drawingHistoryTimer.current = null
    }
    state.finishHistoryGroup('chart')
    state.setChartDrawings(state.chartDrawings.filter((_, drawingIndex) => drawingIndex !== index))
    state.finishHistoryGroup('chart')
    setSelectedDrawingIndex(null)
    setEraseMode(false)
  }
  const plotLayout = useMemo(() => ({
    uirevision: resetRevision,
    selectionrevision: selectionRevision,
    selections: selectionOutline,
    editrevision: JSON.stringify(state.chartDrawings),
    autosize: true,
    shapes: state.chartDrawings.map((shape, index) => selectedDrawingIndex === index
      ? { ...shape, line: { ...shape.line, color: '#1d4ed8', width: (shape.line?.width ?? 2) + 1 } }
      : shape),
    annotations: spotlightAnnotations,
    newshape: {
      line: { color: '#2563eb', width: 2 },
      fillcolor: 'rgba(37,99,235,0.12)',
    },
    margin: { l: 58, r: 24, t: 24, b: 52 },
    paper_bgcolor: '#ffffff',
    plot_bgcolor: '#ffffff',
    font: { family: 'Inter, system-ui, sans-serif', size: 12, color: '#475569' },
    hovermode: 'closest' as const,
    dragmode: dragMode,
    legend: { orientation: 'h' as const, y: -0.16, x: 0 },
    xaxis: {
      title: state.xVar,
      range: axisRanges.x ?? undefined,
      autorange: axisRanges.x === null ? true : undefined,
      gridcolor: '#e9eef4',
      zerolinecolor: '#d8e0ea',
    },
    yaxis: {
      title: state.yVar,
      range: axisRanges.y ?? undefined,
      autorange: axisRanges.y === null ? true : undefined,
      gridcolor: '#e9eef4',
      zerolinecolor: '#d8e0ea',
    },
  }), [axisRanges, dragMode, resetRevision, selectionOutline, selectionRevision, selectedDrawingIndex, spotlightAnnotations, state.chartDrawings, state.xVar, state.yVar])

  const handlePlotRelayout = (event: Plotly.PlotRelayoutEvent) => {
    const updates = event as Record<string, unknown>
    if (Array.isArray(updates.selections) && (updates.selections.length > 0 || chartSelectionRows === null)) {
      setSelectionOutline(updates.selections as PlotSelectionOutline[])
    }
    const updatedRange = (axis: 'xaxis' | 'yaxis'): AxisRange | null | undefined => {
      const range = updates[`${axis}.range`]
      if (Array.isArray(range) && range.length === 2 && range.every((value) => typeof value === 'number')) {
        return [range[0], range[1]]
      }
      const start = updates[`${axis}.range[0]`]
      const end = updates[`${axis}.range[1]`]
      if (typeof start === 'number' && typeof end === 'number') return [start, end]
      return updates[`${axis}.autorange`] === true ? null : undefined
    }
    const xRange = updatedRange('xaxis')
    const yRange = updatedRange('yaxis')
    if ((xRange !== undefined || yRange !== undefined) && !focusAnimationActive.current) {
      setAxisRanges((current) => {
        const next = { x: xRange === undefined ? current.x : xRange, y: yRange === undefined ? current.y : yRange }
        const isEqual = (left: AxisRange | null, right: AxisRange | null) =>
          left === right || (left !== null && right !== null && left[0] === right[0] && left[1] === right[1])
        return isEqual(current.x, next.x) && isEqual(current.y, next.y) ? current : next
      })
    }
    const plotDragModes: PlotDragMode[] = ['zoom', 'pan', 'select', 'lasso', 'drawclosedpath', 'drawopenpath', 'drawline', 'drawrect', 'drawcircle', 'eraseshape']
    if (typeof updates.dragmode === 'string' && plotDragModes.includes(updates.dragmode as PlotDragMode)) {
      if (autoPanPending.current && updates.dragmode !== 'pan') {
        const panButton = plotRef.current?.querySelector<HTMLElement>('.modebar-btn[data-title="Pan"]')
        panButton?.click()
      }
      if (!autoPanPending.current || updates.dragmode === 'pan') {
        if (updates.dragmode === 'pan') autoPanPending.current = false
        if (dragMode !== updates.dragmode && selectionOutline.length > 0) {
          setSelectionRevision((revision) => revision + 1)
        }
        dragModeRef.current = updates.dragmode as PlotDragMode
        setDragMode(updates.dragmode as PlotDragMode)
      }
    }

    const shapeArray = updates.shapes
    const shapeUpdates = Object.entries(updates).filter(([key]) => /^shapes\[\d+\](\.|$)/.test(key))
    if (shapeUpdates.length === 0 && !Array.isArray(shapeArray)) return
    const nextShapes = Array.isArray(shapeArray)
      ? shapeArray.map((shape, index) => {
        const normalized = shape && typeof shape === 'object' ? shape as Partial<Plotly.Shape> : {}
        if (selectedDrawingIndex !== index) return normalized
        const original = state.chartDrawings[index]
        return original ? { ...normalized, line: original.line } : normalized
      })
      : [...state.chartDrawings]
    if (!Array.isArray(shapeArray)) {
      for (const [key, value] of shapeUpdates) {
        const match = /^shapes\[(\d+)\](?:\.(.+))?$/.exec(key)
        if (!match) continue
        const index = Number(match[1])
        const property = match[2]
        if (value == null && !property) {
          nextShapes.splice(index, 1)
        } else {
          while (nextShapes.length <= index) nextShapes.push({})
          if (property) nextShapes[index] = { ...nextShapes[index], [property]: value }
          else if (typeof value === 'object') nextShapes[index] = value as Partial<Plotly.Shape>
        }
      }
    }
    if (JSON.stringify(nextShapes) === JSON.stringify(state.chartDrawings)) return
    if (nextShapes.length !== state.chartDrawings.length) setSelectedDrawingIndex(null)
    state.setChartDrawings(nextShapes)
    if (drawingHistoryTimer.current !== null) window.clearTimeout(drawingHistoryTimer.current)
    drawingHistoryTimer.current = window.setTimeout(() => {
      drawingHistoryTimer.current = null
      state.finishHistoryGroup('chart')
    }, 350)
  }

  if (!dataset) {
    return (
      <main className="workspace empty-workspace">
        <div className="empty-state">
          <div className="empty-icon"><BarChart3 size={30} /></div>
          <h1>Explore your data</h1>
          <p>Paste a spreadsheet range or import a CSV or Excel file to create a scatter plot.</p>
          <div className="empty-actions">
            <button className="button primary" onClick={() => window.dispatchEvent(new Event('scatterlab-paste'))}><ClipboardPaste size={16} /> Paste spreadsheet</button>
            <button className="button" onClick={() => window.dispatchEvent(new Event('scatterlab-import'))}><FolderOpen size={16} /> Import file</button>
            <button className="button" aria-label="Create blank spreadsheet with 50 rows and 10 columns" onClick={() => window.dispatchEvent(new Event('scatterlab-create-blank'))}><FileSpreadsheet size={16} /> Blank (50 x 10)</button>
          </div>
          <span className="privacy-note">Data stays in your browser</span>
        </div>
      </main>
    )
  }

  return (
    <main className="workspace">
      <div className="chart-header">
        <div>
          <h2>{state.yVar || 'Y variable'} vs {state.xVar || 'X variable'}</h2>
          <span>{filteredIndices.length.toLocaleString()} of {dataset.rows.length.toLocaleString()} observations</span>
        </div>
        <div className="chart-actions">
          {state.chartSelectionRows !== null && (
            <button className="button" onClick={() => clearChartSelection(true)}>Clear selection</button>
          )}
          <button className="button reset-zoom" title="Reset zoom to fit all points" onClick={() => window.dispatchEvent(new Event('scatterlab-reset'))}><RotateCcw size={14} /> Reset zoom</button>
          <button className="icon-button" title="Export chart" onClick={() => window.dispatchEvent(new Event('scatterlab-export-chart'))}><Download size={16} /></button>
          <button className="icon-button" title="Chart settings"><Settings size={16} /></button>
        </div>
      </div>
      <div className="chart-layout">
        <div
          className={state.focusedObservation === null ? 'plot-area' : 'plot-area spotlight'}
          tabIndex={0}
          aria-label="Chart drawing area"
          onClickCapture={(event) => {
            const target = event.target
            if (!(target instanceof Element)) return
            const modebarButton = target.closest<HTMLElement>('.modebar-btn')
            if (modebarButton) {
              const label = modebarButton.getAttribute('data-title') ?? modebarButton.title
              const nextDragMode: Record<string, PlotDragMode> = {
                Zoom: 'zoom',
                Pan: 'pan',
                'Box Select': 'select',
                'Lasso Select': 'lasso',
                'Draw line': 'drawline',
                'Draw rectangle': 'drawrect',
                'Draw circle': 'drawcircle',
                'Draw open freeform': 'drawopenpath',
                'Draw closed freeform': 'drawclosedpath',
                'Erase active shape': 'eraseshape',
              }
              if (nextDragMode[label]) {
                autoPanPending.current = false
                dragModeRef.current = nextDragMode[label]
              }
              if ((label === 'Box Select' || label === 'Lasso Select') && state.chartSelectionRows !== null) {
                clearChartSelection()
              }
              if (label === 'Erase active shape') {
                setEraseMode((active) => !active)
                setSelectedDrawingIndex(null)
              }
              return
            }
            const shapeLayer = target.closest('.shapelayer')
            const shapeGroup = target.closest<SVGGElement>('[data-index]')
            if (!shapeLayer || !shapeGroup || !shapeLayer.contains(shapeGroup)) {
              setSelectedDrawingIndex(null)
              return
            }
            const index = Number(shapeGroup.getAttribute('data-index'))
            if (Number.isInteger(index) && index >= 0 && index < state.chartDrawings.length) {
              if (eraseMode) {
                event.preventDefault()
                event.stopPropagation()
                deleteDrawing(index)
                return
              }
              setSelectedDrawingIndex(index)
              event.currentTarget.focus({ preventScroll: true })
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Delete' || selectedDrawingIndex === null) return
            event.preventDefault()
            deleteDrawing(selectedDrawingIndex)
          }}
        >
          <Suspense fallback={<div className="plot-loading">Loading chart…</div>}>
            <Plot
              data={visibleTraces as Plotly.Data[]}
              layout={plotLayout}
              config={plotConfig}
              style={plotStyle}
              useResizeHandler
              onInitialized={(_figure, graphDiv) => { plotRef.current = graphDiv as PlotGraph }}
              onAfterPlot={() => {
                const pending = pendingFocusAnimation.current
                const graph = plotRef.current
                if (!pending || !graph) return
                pendingFocusAnimation.current = null
                focusAnimationActive.current = true
                void import('plotly.js-gl2d-dist-min')
                  .then(({ default: Plotly }) => Plotly.animate(graph, {
                    layout: { xaxis: { range: pending.x }, yaxis: { range: pending.y } },
                  }, {
                    mode: 'immediate',
                    fromcurrent: true,
                    transition: { duration: 500, easing: 'cubic-in-out' },
                    frame: { duration: 500, redraw: false },
                  }))
                  .then(() => {
                    if (pending.revision !== focusAnimationRevision.current) return
                    focusAnimationActive.current = false
                    setAxisRanges({ x: pending.x, y: pending.y })
                  })
                  .catch((error: unknown) => {
                    if (pending.revision !== focusAnimationRevision.current) return
                    focusAnimationActive.current = false
                    console.error('Could not animate the chart spotlight.', error)
                    setAxisRanges({ x: pending.x, y: pending.y })
                  })
              }}
              onRelayout={handlePlotRelayout}
              onSelected={(event) => {
                const rows = (event?.points ?? []).map((point: { customdata: unknown }) => Number(point.customdata)).filter((index: number) => Number.isFinite(index))
                if (rows.length === 0) return
                const selections = (event as Plotly.PlotSelectionEvent & { selections?: PlotSelectionOutline[] }).selections
                if (selections) setSelectionOutline(selections)
                state.setChartSelection([...new Set<number>(rows)])
                setSelectionRevision((revision) => revision + 1)
                autoPanPending.current = true
                dragModeRef.current = 'pan'
                setDragMode('pan')
              }}
              onClick={(event) => {
                const point = event.points[0]
                if (point) {
                  const rowIndex = Number(point.customdata)
                  state.setSelectedRows([rowIndex])
                  state.setFocusedObservation(null)
                  setSelectedDetails({ rowIndex, group: String(point.fullData.name ?? '') })
                } else {
                  state.setFocusedObservation(null)
                  setSelectedDetails(null)
                }
              }}
            />
          </Suspense>
        </div>
        <ResizeHandle
          orientation="vertical"
          value={controlsWidth}
          direction={-1}
          onResize={onControlsResize}
          onResizeEnd={() => state.finishHistoryGroup('chart')}
          label="Resize chart settings panel"
        />
        <aside className="chart-controls" style={{ width: controlsWidth, flexBasis: controlsWidth }}>
          <section className="control-section">
            <div className="section-heading"><span>Appearance</span></div>
            <label>Point size <span>{pointSize}px</span><input type="range" min="3" max="16" value={pointSize} onChange={(event) => state.setPointSize(Number(event.target.value))} onPointerUp={() => state.finishHistoryGroup('chart')} /></label>
            <label>Opacity <span>{Math.round(opacity * 100)}%</span><input type="range" min="10" max="100" value={opacity * 100} onChange={(event) => state.setOpacity(Number(event.target.value) / 100)} onPointerUp={() => state.finishHistoryGroup('chart')} /></label>
            <label className="toggle-row"><span>Marker border</span><input type="checkbox" checked={border} onChange={(event) => state.setMarkerBorder(event.target.checked)} /></label>
          </section>
          <section className="control-section">
            <div className="section-heading"><span>Groups</span><button className="text-button" onClick={state.showAllGroups}>Show all</button></div>
            <details className="legend-options">
              <summary>Group display options</summary>
              <label>Color gradient
                <select value={state.groupPalette} onChange={(event) => {
                  const value = event.currentTarget.value
                  if (value === 'viridis' || value === 'ocean' || value === 'sunset') state.setGroupPalette(value)
                }}>
                  <option value="viridis">Viridis</option>
                  <option value="ocean">Ocean</option>
                  <option value="sunset">Sunset</option>
                </select>
              </label>
            </details>
            <div className="legend-list">
              {groups.map((group, index) => (
                <div key={group} className="legend-item">
                  <button
                    className={state.highlightGroups.includes(group) ? 'legend-group active' : 'legend-group'}
                    onClick={() => state.toggleHighlightGroup(group)}
                    aria-label={`Highlight group ${group}`}
                  >
                    <span className="legend-swatch" style={{ background: getGroupColor(state.groupPalette, index, groups.length) }} />
                    <span>{group}</span>
                    <span className="legend-count">{groupedIndices.get(group)?.length ?? 0}</span>
                  </button>
                  <button
                    className="legend-visibility"
                    aria-label={`${state.hiddenGroups.includes(group) ? 'Show' : 'Hide'} group ${group}`}
                    title={`${state.hiddenGroups.includes(group) ? 'Show' : 'Hide'} ${group}`}
                    onClick={() => state.toggleHiddenGroup(group)}
                  >{state.hiddenGroups.includes(group) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
      {selectedDetails && (
        <aside className="details-popover">
          <div className="details-header">
            <strong>Observation</strong>
            <button className="icon-button" onClick={() => setSelectedDetails(null)}><X size={14} /></button>
          </div>
          {overlaps.length > 1 && <div className="overlap-nav"><span>{overlapPosition + 1} of {overlaps.length} overlapping observations</span><button onClick={() => setSelectedDetails({ rowIndex: overlaps[(overlapPosition + 1) % overlaps.length], group: selectedDetails.group })}>Next</button></div>}
          <dl>{Object.entries(dataset.rows[selectedDetails.rowIndex]).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value == null ? 'Missing' : String(value)}</dd></div>)}</dl>
        </aside>
      )}
    </main>
  )
}

const SpreadsheetCell = memo(function SpreadsheetCell({
  rowIndex,
  columnIndex,
  columnName,
  sourceRowNumber,
  value,
  selected,
  editing,
  navigateOnArrow,
  draft,
  onDraftChange,
  onStartEditing,
  onBeginDirectEdit,
  onCommitEdit,
  onFinishEditing,
  onEnter,
  onArrowNavigate,
  onCancelEdit,
}: {
  rowIndex: number
  columnIndex: number
  columnName: string
  sourceRowNumber: number
  value: unknown
  selected: boolean
  editing: boolean
  navigateOnArrow: boolean
  draft: string
  onDraftChange: (value: string) => void
  onStartEditing: (row: number, column: number) => void
  onBeginDirectEdit: () => void
  onCommitEdit: (row: number, column: number, value: string) => void
  onFinishEditing: () => void
  onEnter: (row: number, column: number, value: string) => void
  onArrowNavigate: (row: number, column: number, key: string) => void
  onCancelEdit: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const committed = useRef(false)
  const displayValue = value == null ? '' : String(value)

  useEffect(() => {
    if (!editing) return
    committed.current = false
    inputRef.current?.focus()
    const end = inputRef.current?.value.length ?? 0
    inputRef.current?.setSelectionRange(end, end)
  }, [editing])

  const commit = () => {
    if (!committed.current) {
      committed.current = true
      onCommitEdit(rowIndex, columnIndex, draft)
    }
    onFinishEditing()
  }

  return (
    <td
      data-cell-row={rowIndex}
      data-cell-column={columnIndex}
      className={selected ? 'cell-selected' : ''}
      onDoubleClick={() => onStartEditing(rowIndex, columnIndex)}
      aria-label={`Row ${sourceRowNumber}, ${columnName}`}
    >
      {editing ? (
        <input
          ref={inputRef}
          className="spreadsheet-cell-editor"
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          onBlur={commit}
          onPointerDown={onBeginDirectEdit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onEnter(rowIndex, columnIndex, draft)
            } else if (navigateOnArrow && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
              event.preventDefault()
              event.stopPropagation()
              commit()
              onArrowNavigate(rowIndex, columnIndex, event.key)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              committed.current = true
              onCancelEdit()
            } else if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
              event.stopPropagation()
            }
          }}
          aria-label={`Edit row ${sourceRowNumber}, ${columnName}`}
        />
      ) : (
        <div className="spreadsheet-cell-value">{displayValue}</div>
      )}
    </td>
  )
})

function SpreadsheetWorkspace() {
  const state = useAppStore(useShallow((store) => ({
    dataset: store.dataset,
    columnWidths: store.columnWidths,
    setColumnWidth: store.setColumnWidth,
    selectedRows: store.selectedRows,
    setSelectedRows: store.setSelectedRows,
    pasteCells: store.pasteCells,
    clearCells: store.clearCells,
    renameColumn: store.renameColumn,
    setVariableType: store.setVariableType,
    fillMissingValues: store.fillMissingValues,
    updateCell: store.updateCell,
    finishHistoryGroup: store.finishHistoryGroup,
    addRow: store.addRow,
    addColumn: store.addColumn,
    insertRow: store.insertRow,
    insertColumn: store.insertColumn,
    deleteRow: store.deleteRow,
    deleteColumn: store.deleteColumn,
    historySelection: store.historySelection,
  })))
  const dataset = state.dataset
  const columnWidths = state.columnWidths
  const { setSelectedRows, updateCell, finishHistoryGroup } = state
  const [selection, setSelection] = useState<{ anchorRow: number; anchorColumn: number; focusRow: number; focusColumn: number } | null>(null)
  const [editingCell, setEditingCell] = useState<{ row: number; column: number } | null>(null)
  const [editingMode, setEditingMode] = useState<'replace' | 'direct' | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [selectedColumn, setSelectedColumn] = useState<number | null>(null)
  const [columnNameDraft, setColumnNameDraft] = useState('')
  const [defaultValueDraft, setDefaultValueDraft] = useState('')
  const [editingColumnName, setEditingColumnName] = useState<number | null>(null)
  const [contextMenu, setContextMenu] = useState<SpreadsheetContextMenuState | null>(null)
  const dragAnchor = useRef<{ row: number; column: number } | null>(null)
  const dragFocus = useRef<{ row: number; column: number } | null>(null)
  const dragFrame = useRef<number | null>(null)
  const dragScrollFrame = useRef<number | null>(null)
  const dragPointer = useRef<{ x: number; y: number } | null>(null)
  const rowSyncTimer = useRef<number | null>(null)
  const pendingRowSync = useRef<{ anchor: { row: number; column: number }; focus: { row: number; column: number } } | null>(null)
  const selectedRowsRange = useRef('')
  const spreadsheetScrollRef = useRef<HTMLDivElement>(null)
  const spreadsheetGridRef = useRef<HTMLDivElement>(null)
  const selectionBoxRef = useRef<HTMLDivElement>(null)
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const [scrollMetrics, setScrollMetrics] = useState({ top: 0, height: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const hasDataset = Boolean(dataset)
  const selectionRef = useRef<typeof selection>(null)

  useEffect(() => {
    if (!hasDataset || !spreadsheetScrollRef.current) return
    const node = spreadsheetScrollRef.current
    const updateHeight = () => setScrollMetrics((current) => ({ ...current, height: node.clientHeight }))
    const observer = new ResizeObserver(updateHeight)
    observer.observe(node)
    updateHeight()
    return () => observer.disconnect()
  }, [hasDataset])

  const syncSelectedRows = useCallback((anchor: { row: number; column: number }, focus: { row: number; column: number }) => {
    if (rowSyncTimer.current !== null) window.clearTimeout(rowSyncTimer.current)
    rowSyncTimer.current = null
    pendingRowSync.current = null
    const firstRow = Math.min(anchor.row, focus.row)
    const lastRow = Math.max(anchor.row, focus.row)
    const range = `${firstRow}:${lastRow}`
    const currentRows = useAppStore.getState().selectedRows
    const rowsMatch = currentRows.length === lastRow - firstRow + 1
      && currentRows[0] === firstRow
      && currentRows[currentRows.length - 1] === lastRow
    if (selectedRowsRange.current !== range || !rowsMatch) {
      selectedRowsRange.current = range
      setSelectedRows(Array.from({ length: lastRow - firstRow + 1 }, (_, index) => firstRow + index))
    }
  }, [setSelectedRows])

  const scheduleSelectedRowsSync = useCallback((anchor: { row: number; column: number }, focus: { row: number; column: number }) => {
    pendingRowSync.current = { anchor, focus }
    if (rowSyncTimer.current !== null) window.clearTimeout(rowSyncTimer.current)
    rowSyncTimer.current = window.setTimeout(() => {
      rowSyncTimer.current = null
      const pending = pendingRowSync.current
      pendingRowSync.current = null
      if (pending) syncSelectedRows(pending.anchor, pending.focus)
    }, 80)
  }, [syncSelectedRows])

  const flushSelectedRowsSync = useCallback(() => {
    const pending = pendingRowSync.current
    if (pending) syncSelectedRows(pending.anchor, pending.focus)
  }, [syncSelectedRows])

  const selectRange = useCallback((anchor: { row: number; column: number }, focus: { row: number; column: number }, syncRows = true) => {
    const nextSelection = {
      anchorRow: anchor.row,
      anchorColumn: anchor.column,
      focusRow: focus.row,
      focusColumn: focus.column,
    }
    selectionRef.current = nextSelection
    setSelection((current) => current
      && current.anchorRow === anchor.row
      && current.anchorColumn === anchor.column
      && current.focusRow === focus.row
      && current.focusColumn === focus.column
      ? current
      : nextSelection)
    if (syncRows) syncSelectedRows(anchor, focus)
  }, [syncSelectedRows])

  const scrollToCell = useCallback((row: number | null, column: number) => {
    const scroll = spreadsheetScrollRef.current
    const grid = spreadsheetGridRef.current
    if (!scroll || !grid) return

    const cell = row === null
      ? null
      : grid.querySelector<HTMLElement>(`[data-cell-row="${row}"][data-cell-column="${column}"]`)
    const columnHeader = grid.querySelector<HTMLElement>(`th[data-column-index="${column}"]`)
    const scrollRect = scroll.getBoundingClientRect()
    const viewportTop = scrollRect.top + scroll.clientTop
    const viewportLeft = scrollRect.left + scroll.clientLeft
    const viewportBottom = viewportTop + scroll.clientHeight
    const viewportRight = viewportLeft + scroll.clientWidth
    const stickyHeader = grid.querySelector<HTMLElement>('thead th')
    const stickyHeaderBottom = stickyHeader?.getBoundingClientRect().bottom ?? viewportTop
    const rowHeaderRight = grid.querySelector<HTMLElement>('thead .row-number')?.getBoundingClientRect().right ?? viewportLeft
    const usableTop = Math.max(viewportTop, stickyHeaderBottom) + 8
    const usableBottom = viewportBottom - 12
    const usableLeft = Math.max(viewportLeft, rowHeaderRight) + 8
    const usableRight = viewportRight - 10

    if (cell) {
      const rect = cell.getBoundingClientRect()
      if (row !== null) {
        if (rect.top < usableTop) scroll.scrollTop -= usableTop - rect.top
        else if (rect.bottom > usableBottom) scroll.scrollTop += rect.bottom - usableBottom
      }
      if (rect.left < usableLeft) scroll.scrollLeft -= usableLeft - rect.left
      else if (rect.right > usableRight) scroll.scrollLeft += rect.right - usableRight
      return
    }

    if (row !== null) {
      const rowTop = 34 + row * 30
      if (rowTop < scroll.scrollTop + 42) scroll.scrollTop = Math.max(0, rowTop - 42)
      else if (rowTop + 30 > scroll.scrollTop + scroll.clientHeight - 12) {
        scroll.scrollTop = rowTop + 30 - scroll.clientHeight + 12
      }
    }
    if (columnHeader) {
      const rect = columnHeader.getBoundingClientRect()
      if (rect.left < usableLeft) scroll.scrollLeft -= usableLeft - rect.left
      else if (rect.right > usableRight) scroll.scrollLeft += rect.right - usableRight
    }
  }, [])

  const focusCellAndScroll = useCallback((row: number | null, column: number) => {
    if (row !== null) selectRange({ row, column }, { row, column })
    requestAnimationFrame(() => {
      scrollToCell(row, column)
      spreadsheetScrollRef.current?.focus({ preventScroll: true })
    })
  }, [scrollToCell, selectRange])

  useEffect(() => {
    const target = state.historySelection
    if (!target || !dataset || dataset.rows.length === 0 || dataset.variables.length === 0) return
    const row = Math.max(0, Math.min(dataset.rows.length - 1, target.row))
    const column = Math.max(0, Math.min(dataset.variables.length - 1, target.column))
    const frame = requestAnimationFrame(() => {
      selectRange({ row, column }, { row, column })
      scrollToCell(row, column)
      spreadsheetScrollRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [dataset, scrollToCell, selectRange, state.historySelection])

  const openContextMenu = useCallback((x: number, y: number, target: SpreadsheetContextTarget) => {
    const menuHeight = target.kind === 'row' ? 170 : 235
    setContextMenu({
      x: Math.max(8, Math.min(x, window.innerWidth - 210)),
      y: Math.max(8, Math.min(y, window.innerHeight - menuHeight)),
      target,
    })
    requestAnimationFrame(() => contextMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus())
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const dismissOutside = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Node) || !contextMenuRef.current?.contains(event.target)) {
        setContextMenu(null)
      }
    }
    const dismissEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('pointerdown', dismissOutside)
    window.addEventListener('keydown', dismissEscape)
    return () => {
      window.removeEventListener('pointerdown', dismissOutside)
      window.removeEventListener('keydown', dismissEscape)
    }
  }, [contextMenu])

  const scheduleDragSelection = useCallback((focus: { row: number; column: number }) => {
    dragFocus.current = focus
    if (dragFrame.current !== null) return
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = null
      const anchor = dragAnchor.current
      const latestFocus = dragFocus.current
      if (anchor && latestFocus) selectRange(anchor, latestFocus, false)
    })
  }, [selectRange])

  const autoScrollDrag = useCallback(function autoScrollDrag() {
    dragScrollFrame.current = null
    const scroll = spreadsheetScrollRef.current
    const pointer = dragPointer.current
    if (!scroll || !pointer || !dragAnchor.current) return

    const rect = scroll.getBoundingClientRect()
    const viewportTop = rect.top + scroll.clientTop
    const viewportLeft = rect.left + scroll.clientLeft
    const viewportBottom = viewportTop + scroll.clientHeight
    const viewportRight = viewportLeft + scroll.clientWidth
    const edgeSize = 36
    const contentTop = viewportTop + 34
    const contentLeft = viewportLeft + 48
    let deltaX = 0
    let deltaY = 0

    if (pointer.x >= viewportLeft && pointer.x <= viewportRight) {
      const topDistance = pointer.y - viewportTop
      const bottomDistance = viewportBottom - pointer.y
      if (topDistance >= 0 && topDistance < edgeSize) deltaY = -Math.max(2, Math.ceil((edgeSize - topDistance) / 3))
      else if (bottomDistance >= 0 && bottomDistance < edgeSize) deltaY = Math.max(2, Math.ceil((edgeSize - bottomDistance) / 3))
    }
    if (pointer.y >= contentTop && pointer.y <= viewportBottom) {
      const leftDistance = pointer.x - contentLeft
      const rightDistance = viewportRight - pointer.x
      if (leftDistance >= 0 && leftDistance < edgeSize) deltaX = -Math.max(2, Math.ceil((edgeSize - leftDistance) / 3))
      else if (rightDistance >= 0 && rightDistance < edgeSize) deltaX = Math.max(2, Math.ceil((edgeSize - rightDistance) / 3))
    }
    if (deltaX === 0 && deltaY === 0) return

    const previousTop = scroll.scrollTop
    const previousLeft = scroll.scrollLeft
    scroll.scrollTop += deltaY
    scroll.scrollLeft += deltaX
    if (scroll.scrollTop === previousTop && scroll.scrollLeft === previousLeft) return

    const focusY = pointer.y < contentTop ? contentTop + 1 : pointer.y
    const focus = getSpreadsheetCellCoordinates(document.elementFromPoint(pointer.x, focusY) ?? document.body)
    if (focus && (focus.row !== dragFocus.current?.row || focus.column !== dragFocus.current.column)) {
      scheduleDragSelection(focus)
    }
    dragScrollFrame.current = requestAnimationFrame(autoScrollDrag)
  }, [scheduleDragSelection])

  useEffect(() => {
    const trackPointer = (event: globalThis.PointerEvent) => {
      if (!dragAnchor.current) return
      dragPointer.current = { x: event.clientX, y: event.clientY }
      const focus = getSpreadsheetCellCoordinates(event.target ?? document.body)
      if (focus && (focus.row !== dragFocus.current?.row || focus.column !== dragFocus.current.column)) {
        scheduleDragSelection(focus)
      }
      if (dragScrollFrame.current === null) dragScrollFrame.current = requestAnimationFrame(autoScrollDrag)
    }
    const stopDragging = () => {
      const anchor = dragAnchor.current
      const focus = dragFocus.current
      setIsDragging(false)
      if (dragFrame.current !== null) {
        cancelAnimationFrame(dragFrame.current)
        dragFrame.current = null
      }
      if (dragScrollFrame.current !== null) {
        cancelAnimationFrame(dragScrollFrame.current)
        dragScrollFrame.current = null
      }
      dragPointer.current = null
      if (anchor && focus) {
        selectRange(anchor, focus, false)
        syncSelectedRows(anchor, focus)
      }
      dragAnchor.current = null
      dragFocus.current = null
    }
    window.addEventListener('pointerup', stopDragging)
    window.addEventListener('pointercancel', stopDragging)
    window.addEventListener('pointermove', trackPointer)
    return () => {
      window.removeEventListener('pointerup', stopDragging)
      window.removeEventListener('pointercancel', stopDragging)
      window.removeEventListener('pointermove', trackPointer)
      if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current)
      if (dragScrollFrame.current !== null) cancelAnimationFrame(dragScrollFrame.current)
      if (rowSyncTimer.current !== null) window.clearTimeout(rowSyncTimer.current)
      rowSyncTimer.current = null
      const pending = pendingRowSync.current
      pendingRowSync.current = null
      if (pending) syncSelectedRows(pending.anchor, pending.focus)
    }
  }, [autoScrollDrag, scheduleDragSelection, selectRange, syncSelectedRows])

  const finishEditing = useCallback(() => {
    setEditingCell(null)
    setEditingMode(null)
    setEditDraft('')
    finishHistoryGroup('spreadsheet')
  }, [finishHistoryGroup])

  const beginDirectEdit = useCallback(() => setEditingMode('direct'), [])

  const startEditing = useCallback((row: number, column: number, initialText?: string) => {
    setEditingCell({ row, column })
    setEditingMode(initialText === undefined ? 'direct' : 'replace')
    const dataset = useAppStore.getState().dataset
    const variable = dataset?.variables[column]
    const value = variable ? dataset?.rows[row]?.[variable.name] : null
    setEditDraft(initialText ?? (value == null ? '' : String(value)))
  }, [])

  const commitEdit = useCallback((row: number, column: number, value: string) => {
    const variable = useAppStore.getState().dataset?.variables[column]
    if (variable) updateCell(row, variable.name, value)
    finishEditing()
  }, [finishEditing, updateCell])

  const moveSelection = useCallback((row: number, column: number, extend: boolean) => {
    const rowCount = dataset?.rows.length ?? 0
    const columnCount = dataset?.variables.length ?? 0
    if (rowCount === 0 || columnCount === 0) return
    const wrap = (value: number, count: number) => ((value % count) + count) % count
    const next = {
      row: wrap(row, rowCount),
      column: wrap(column, columnCount),
    }
    const currentSelection = selectionRef.current
    const pivot = currentSelection
      ? {
          row: Math.min(currentSelection.anchorRow, currentSelection.focusRow),
          column: Math.min(currentSelection.anchorColumn, currentSelection.focusColumn),
        }
      : next
    const anchor = extend && currentSelection
      ? pivot
      : next
    selectRange(anchor, next, false)
    scheduleSelectedRowsSync(anchor, next)
    scrollToCell(next.row, next.column)
  }, [dataset, scheduleSelectedRowsSync, scrollToCell, selectRange])

  const handleEnter = useCallback((row: number, column: number, value: string) => {
    commitEdit(row, column, value)
    const rowCount = dataset?.rows.length ?? 0
    if (rowCount > 0) moveSelection((row + 1) % rowCount, column, false)
    requestAnimationFrame(() => spreadsheetScrollRef.current?.focus({ preventScroll: true }))
  }, [commitEdit, dataset?.rows.length, moveSelection])

  const handleArrowNavigate = useCallback((row: number, column: number, key: string) => {
    const delta = key === 'ArrowUp' ? [-1, 0]
      : key === 'ArrowDown' ? [1, 0]
        : key === 'ArrowLeft' ? [0, -1]
          : [0, 1]
    moveSelection(row + delta[0], column + delta[1], false)
    requestAnimationFrame(() => spreadsheetScrollRef.current?.focus({ preventScroll: true }))
  }, [moveSelection])

  const cancelEdit = useCallback(() => {
    finishEditing()
    requestAnimationFrame(() => spreadsheetScrollRef.current?.focus({ preventScroll: true }))
  }, [finishEditing])

  const rangeBounds = () => {
    if (!selection) return null
    return {
      firstRow: Math.min(selection.anchorRow, selection.focusRow),
      lastRow: Math.max(selection.anchorRow, selection.focusRow),
      firstColumn: Math.min(selection.anchorColumn, selection.focusColumn),
      lastColumn: Math.max(selection.anchorColumn, selection.focusColumn),
    }
  }
  const bounds = rangeBounds()
  const selectedRowSet = useMemo(() => new Set(state.selectedRows), [state.selectedRows])
  const rowCount = dataset?.rows.length ?? 0
  const shouldVirtualize = rowCount * (dataset?.variables.length ?? 0) > 500
  const overscan = 8
  const visibleCount = Math.ceil(scrollMetrics.height / 30) + overscan * 2
  const maxStart = Math.max(0, rowCount - visibleCount)
  const visibleStart = shouldVirtualize
    ? Math.min(maxStart, Math.max(0, Math.floor(scrollMetrics.top / 30) - overscan))
    : 0
  const visibleEnd = shouldVirtualize
    ? Math.min(rowCount, visibleStart + visibleCount)
    : rowCount
  const visibleRows = dataset?.rows.slice(visibleStart, visibleEnd) ?? []

  useLayoutEffect(() => {
    const grid = spreadsheetGridRef.current
    const box = selectionBoxRef.current
    if (!grid || !box || editingCell || !selection || !dataset?.rows.length || !dataset.variables.length) {
      if (box) box.style.visibility = 'hidden'
      return
    }

    const firstRow = Math.max(0, visibleStart, Math.min(selection.anchorRow, selection.focusRow))
    const lastRow = Math.min(dataset.rows.length - 1, visibleEnd - 1, Math.max(selection.anchorRow, selection.focusRow))
    const firstColumn = Math.max(0, Math.min(selection.anchorColumn, selection.focusColumn))
    const lastColumn = Math.min(dataset.variables.length - 1, Math.max(selection.anchorColumn, selection.focusColumn))
    if (firstRow > lastRow || firstColumn > lastColumn) {
      box.style.visibility = 'hidden'
      return
    }

    const firstCell = grid.querySelector<HTMLElement>(`[data-cell-row="${firstRow}"][data-cell-column="${firstColumn}"]`)
    const lastCell = grid.querySelector<HTMLElement>(`[data-cell-row="${lastRow}"][data-cell-column="${lastColumn}"]`)
    if (!firstCell || !lastCell) {
      box.style.visibility = 'hidden'
      return
    }

    const gridRect = grid.getBoundingClientRect()
    const firstRect = firstCell.getBoundingClientRect()
    const lastRect = lastCell.getBoundingClientRect()
    box.style.transform = `translate3d(${firstRect.left - gridRect.left}px, ${firstRect.top - gridRect.top}px, 0)`
    box.style.width = `${lastRect.right - firstRect.left}px`
    box.style.height = `${lastRect.bottom - firstRect.top}px`
    box.style.visibility = 'visible'
  }, [columnWidths, dataset, editingCell, selection, visibleStart, visibleEnd])

  if (!dataset) return null

  const handleCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('.column-name-input')) return
    if (!bounds) return
    const values = dataset.rows.slice(bounds.firstRow, bounds.lastRow + 1).map((row) =>
      dataset.variables.slice(bounds.firstColumn, bounds.lastColumn + 1)
        .map((variable) => row[variable.name] == null ? '' : String(row[variable.name]))
        .join('\t')
    )
    event.preventDefault()
    event.clipboardData.setData('text/plain', values.join('\r\n'))
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('.column-name-input')) return
    const cell = target.closest<HTMLElement>('[data-cell-row][data-cell-column]')
    const row = cell ? Number(cell.dataset.cellRow)
      : selection ? Math.min(selection.anchorRow, selection.focusRow) : undefined
    const column = cell ? Number(cell.dataset.cellColumn)
      : selection ? Math.min(selection.anchorColumn, selection.focusColumn) : undefined
    if (row === undefined || column === undefined) return
    let text = event.clipboardData.getData('text/plain')
    if (!text) return
    event.preventDefault()
    finishEditing()
    text = text.replace(/(?:\r\n|\n|\r)$/, '')
    const values = Papa.parse<string[]>(text, { delimiter: '\t', skipEmptyLines: false }).data
    if (!values.length) return
    state.pasteCells(row, column, values)
    const height = values.length
    const width = values.reduce((maximum, pasteRow) => Math.max(maximum, pasteRow.length), 0)
    selectRange({ row, column }, { row: row + height - 1, column: column + width - 1 })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('.column-name-input') || target.closest('.spreadsheet-cell-editor') || editingCell) return
    const currentSelection = selectionRef.current
    if (!currentSelection || !rowCount || !dataset.variables.length) return
    const currentBounds = {
      firstRow: Math.min(currentSelection.anchorRow, currentSelection.focusRow),
      lastRow: Math.max(currentSelection.anchorRow, currentSelection.focusRow),
      firstColumn: Math.min(currentSelection.anchorColumn, currentSelection.focusColumn),
      lastColumn: Math.max(currentSelection.anchorColumn, currentSelection.focusColumn),
    }
    const pivotRow = currentBounds.firstRow
    const pivotColumn = currentBounds.firstColumn
    if (event.key === 'Delete') {
      event.preventDefault()
      const wholeColumnSelected = selectedColumn !== null
        && currentBounds.firstRow === 0
        && currentBounds.lastRow === rowCount - 1
        && currentBounds.firstColumn === selectedColumn
        && currentBounds.lastColumn === selectedColumn
      const wholeRowSelected = currentBounds.firstRow === currentBounds.lastRow
        && currentBounds.firstColumn === 0
        && currentBounds.lastColumn === dataset.variables.length - 1
      if (wholeColumnSelected) deleteColumnAt(currentBounds.firstColumn)
      else if (wholeRowSelected) deleteRowAt(currentBounds.firstRow)
      else state.clearCells(currentBounds.firstRow, currentBounds.lastRow, currentBounds.firstColumn, currentBounds.lastColumn)
      return
    }
    if (event.key === 'Backspace') {
      event.preventDefault()
      startEditing(pivotRow, pivotColumn, '')
      return
    }
    const delta = event.key === 'ArrowUp' ? [-1, 0]
      : event.key === 'ArrowDown' ? [1, 0]
        : event.key === 'ArrowLeft' ? [0, -1]
          : event.key === 'ArrowRight' ? [0, 1]
            : null
    if (delta) {
      event.preventDefault()
      moveSelection(pivotRow + delta[0], pivotColumn + delta[1], event.shiftKey)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      moveSelection((pivotRow + 1) % rowCount, pivotColumn, false)
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      startEditing(pivotRow, pivotColumn, event.key)
    }
  }

  const saveColumnName = () => {
    if (selectedColumn === null) return
    const variable = dataset.variables[selectedColumn]
    if (!variable) return
    state.renameColumn(variable.name, columnNameDraft)
    const renamed = useAppStore.getState().dataset?.variables[selectedColumn]
    if (renamed) {
      setColumnNameDraft(renamed.name)
    }
  }

  const selectColumn = (column: number) => {
    const variable = dataset.variables[column]
    if (!variable) return
    setSelectedColumn(column)
    setColumnNameDraft(variable.name)
    setDefaultValueDraft('')
    if (dataset.rows.length > 0) {
      selectRange({ row: 0, column }, { row: dataset.rows.length - 1, column })
    }
  }

  const selectRow = (row: number) => {
    if (dataset.variables.length === 0) return
    setSelectedColumn(null)
    selectRange({ row, column: 0 }, { row, column: dataset.variables.length - 1 })
  }

  const addRowAndScroll = () => {
    const row = dataset.rows.length
    state.addRow()
    focusCellAndScroll(row, Math.max(0, Math.min(selectionRef.current?.focusColumn ?? 0, dataset.variables.length - 1)))
  }

  const addColumnAndScroll = () => {
    const column = dataset.variables.length
    state.addColumn()
    const variable = useAppStore.getState().dataset?.variables[column]
    if (variable) {
      setSelectedColumn(column)
      setColumnNameDraft(variable.name)
      setDefaultValueDraft('')
    }
    const row = dataset.rows.length > 0
      ? Math.min(selectionRef.current?.focusRow ?? 0, dataset.rows.length - 1)
      : null
    focusCellAndScroll(row, column)
  }

  const insertRowAt = (row: number) => {
    const index = Math.max(0, Math.min(dataset.rows.length, row))
    state.insertRow(index)
    const column = Math.max(0, Math.min(selectionRef.current?.focusColumn ?? 0, dataset.variables.length - 1))
    focusCellAndScroll(index, column)
  }

  const deleteRowAt = (row: number) => {
    const dataRow = dataset.rows[row]
    if (!dataRow) return
    const hasData = dataset.variables.some((variable) => !isMissing(dataRow[variable.name]))
    if (hasData && !window.confirm(`Delete row ${dataset.sourceRowNumbers[row]} and its data? This cannot be undone except with Undo.`)) return
    state.deleteRow(row)
    const rowCountAfterDelete = dataset.rows.length - 1
    if (rowCountAfterDelete > 0 && dataset.variables.length > 0) {
      const nextRow = Math.min(row, rowCountAfterDelete - 1)
      const column = Math.min(selectionRef.current?.focusColumn ?? 0, dataset.variables.length - 1)
      focusCellAndScroll(nextRow, column)
    } else {
      selectionRef.current = null
      setSelection(null)
      state.setSelectedRows([])
    }
  }

  const clearRowAt = (row: number) => {
    if (dataset.variables.length === 0) return
    state.clearCells(row, row, 0, dataset.variables.length - 1)
    selectRange({ row, column: 0 }, { row, column: dataset.variables.length - 1 })
  }

  const insertColumnAt = (column: number) => {
    const index = Math.max(0, Math.min(dataset.variables.length, column))
    state.insertColumn(index)
    const variable = useAppStore.getState().dataset?.variables[index]
    if (variable) {
      setSelectedColumn(index)
      setColumnNameDraft(variable.name)
      setDefaultValueDraft('')
    }
    const row = dataset.rows.length > 0
      ? Math.min(selectionRef.current?.focusRow ?? 0, dataset.rows.length - 1)
      : null
    focusCellAndScroll(row, index)
  }

  const deleteColumnAt = (column: number) => {
    const variable = dataset.variables[column]
    if (!variable) return
    const hasData = dataset.rows.some((row) => !isMissing(row[variable.name]))
    if (hasData && !window.confirm(`Delete column "${variable.name}" and its data? This cannot be undone except with Undo.`)) return
    state.deleteColumn(column)
    const updatedDataset = useAppStore.getState().dataset
    const nextSelectedColumn = selectedColumn === null
      ? null
      : selectedColumn === column
        ? null
        : selectedColumn > column ? selectedColumn - 1 : selectedColumn
    setSelectedColumn(nextSelectedColumn)
    setEditingColumnName(null)
    const selectedVariableAfterDelete = nextSelectedColumn === null
      ? null
      : updatedDataset?.variables[nextSelectedColumn] ?? null
    setColumnNameDraft(selectedVariableAfterDelete?.name ?? '')

    const columnCountAfterDelete = dataset.variables.length - 1
    if (columnCountAfterDelete > 0 && dataset.rows.length > 0) {
      const nextColumn = Math.min(column, columnCountAfterDelete - 1)
      const row = Math.min(selectionRef.current?.focusRow ?? 0, dataset.rows.length - 1)
      focusCellAndScroll(row, nextColumn)
    } else {
      selectionRef.current = null
      setSelection(null)
    }
  }

  const clearColumnAt = (column: number) => {
    if (dataset.rows.length === 0) return
    state.clearCells(0, dataset.rows.length - 1, column, column)
    focusCellAndScroll(0, column)
  }

  const selectedVariable = selectedColumn === null ? null : dataset.variables[selectedColumn] ?? null
  const spreadsheetTableWidth = 48 + dataset.variables.reduce(
    (width, variable) => width + (columnWidths[variable.name] ?? 128),
    0,
  )
  const rowContext = contextMenu?.target.kind === 'row' ? contextMenu.target : null
  const columnContext = contextMenu?.target.kind === 'column' ? contextMenu.target : null

  return (
    <main className="spreadsheet-workspace">
      <div className="spreadsheet-workspace-header">
        <div>
          <h2>Spreadsheet</h2>
          <span>{dataset.rows.length.toLocaleString()} rows · {dataset.variables.length} columns · Click to select · Type to replace · Enter moves down · Ctrl+C / Ctrl+V</span>
        </div>
        <div className="spreadsheet-actions">
          <button className="button" onClick={addColumnAndScroll}>Add column</button>
          <button className="button primary" onClick={addRowAndScroll}>Add row</button>
        </div>
      </div>
      {selectedVariable && (
        <div className="column-editor" aria-label={`Edit column ${selectedVariable.name}`}>
          <label>
            Column name
            <input
              className="column-name-input"
              value={columnNameDraft}
              onChange={(event) => setColumnNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  saveColumnName()
                }
              }}
              aria-label="Column name"
            />
          </label>
          <label>
            Variable type
            <select
              value={selectedVariable.typeOverride ? selectedVariable.type : 'auto'}
              onChange={(event) => {
                const value = event.currentTarget.value
                const type = value === 'auto' ? null
                  : value === 'number' || value === 'category' || value === 'text' ? value
                    : null
                state.setVariableType(selectedVariable.name, type)
              }}
              aria-label="Variable type"
            >
              <option value="auto">Automatic</option>
              <option value="number">Number</option>
              <option value="category">Category</option>
              <option value="text">Text</option>
            </select>
          </label>
          <button className="button primary" onClick={saveColumnName}>Apply name</button>
          <label>
            Default for missing values
            <input
              value={defaultValueDraft}
              onChange={(event) => setDefaultValueDraft(event.target.value)}
              aria-label="Default value for missing values"
            />
          </label>
          <button
            className="button"
            disabled={!defaultValueDraft.trim() || selectedColumn === null}
            onClick={() => {
              state.fillMissingValues(selectedVariable.name, defaultValueDraft)
              setDefaultValueDraft('')
            }}
          >Fill missing</button>
        </div>
      )}
      <div
        ref={spreadsheetScrollRef}
        className={`spreadsheet-scroll spreadsheet-full${isDragging ? ' is-dragging' : ''}`}
        tabIndex={0}
        aria-label="Spreadsheet data grid"
        onScroll={(event) => {
          const top = event.currentTarget.scrollTop
          setScrollMetrics((current) => Math.floor(top / 30) === Math.floor(current.top / 30)
            ? current
            : { ...current, top })
        }}
        onCopy={handleCopy}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        onKeyUp={flushSelectedRowsSync}
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('.spreadsheet-cell-editor')) return
          if (event.button !== 0) return
          const focus = getSpreadsheetCellCoordinates(event.target)
          if (!focus) {
            dragAnchor.current = null
            dragFocus.current = null
            dragPointer.current = null
            if (dragFrame.current !== null) {
              cancelAnimationFrame(dragFrame.current)
              dragFrame.current = null
            }
            if (dragScrollFrame.current !== null) {
              cancelAnimationFrame(dragScrollFrame.current)
              dragScrollFrame.current = null
            }
            setIsDragging(false)
            return
          }
          const currentSelection = selectionRef.current
          setSelectedColumn(null)
          const anchor = event.shiftKey && currentSelection
            ? {
                row: Math.min(currentSelection.anchorRow, currentSelection.focusRow),
                column: Math.min(currentSelection.anchorColumn, currentSelection.focusColumn),
              }
            : focus
          dragAnchor.current = anchor
          dragFocus.current = focus
          dragPointer.current = { x: event.clientX, y: event.clientY }
          setIsDragging(true)
          selectRange(anchor, focus, false)
          event.currentTarget.focus({ preventScroll: true })
        }}
        onFocusCapture={(event) => {
          if (dragAnchor.current) return
          const focus = getSpreadsheetCellCoordinates(event.target)
          if (focus) selectRange(focus, focus)
        }}
      >
        <div ref={spreadsheetGridRef} className="spreadsheet-grid">
        <table className="spreadsheet-table" style={{ width: `${spreadsheetTableWidth}px` }}>
          <colgroup>
            <col className="row-number-column" />
            {dataset.variables.map((variable) => (
              <col key={variable.name} style={{ width: `${columnWidths[variable.name] ?? 128}px` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="row-number">#</th>
              {dataset.variables.map((variable, columnIndex) => (
                <th
                  key={variable.name}
                  data-column-index={columnIndex}
                  className={selectedColumn === columnIndex ? 'selected-column-header' : undefined}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setSelectedColumn(columnIndex)
                    setColumnNameDraft(variable.name)
                    openContextMenu(event.clientX, event.clientY, { kind: 'column', column: columnIndex })
                  }}
                >
                  {editingColumnName === columnIndex ? (
                    <input
                      className="column-name-input"
                      defaultValue={variable.name}
                      autoFocus
                      onBlur={(event) => {
                        state.renameColumn(variable.name, event.currentTarget.value)
                        const renamed = useAppStore.getState().dataset?.variables[columnIndex]
                        if (renamed && selectedColumn === columnIndex) setColumnNameDraft(renamed.name)
                        setEditingColumnName(null)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      }}
                      aria-label={`Rename ${variable.name}`}
                    />
                  ) : (
                    <button
                      className="column-name-button"
                      onClick={() => {
                        selectColumn(columnIndex)
                      }}
                      onDoubleClick={(event) => {
                        event.preventDefault()
                        selectColumn(columnIndex)
                        setEditingColumnName(columnIndex)
                      }}
                      aria-label={`Select column ${variable.name}; double-click to rename`}
                    >
                      {variable.name}
                    </button>
                  )}
                  <ColumnResizeHandle
                    width={state.columnWidths[variable.name] ?? 128}
                    onResize={(width) => state.setColumnWidth(variable.name, width)}
                    onResizeEnd={() => state.finishHistoryGroup('spreadsheet')}
                    label={`Resize column ${variable.name}`}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleStart > 0 && (
            <tr className="virtual-spacer" aria-hidden="true">
              <td colSpan={dataset.variables.length + 1} style={{ height: visibleStart * 30, padding: 0, border: 0 }} />
            </tr>
            )}
            {visibleRows.map((row, visibleIndex) => {
            const index = visibleStart + visibleIndex
            return (
              <tr key={index} className={selectedRowSet.has(index) ? 'selected' : ''}>
              <td
                className="row-number"
                onContextMenu={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  if (dataset.variables.length > 0) {
                    selectRange({ row: index, column: 0 }, { row: index, column: dataset.variables.length - 1 })
                  }
                  openContextMenu(event.clientX, event.clientY, { kind: 'row', row: index })
                }}
              >
                  <button
                    className="row-number-select"
                    aria-label={`Select row ${dataset.sourceRowNumbers[index]}`}
                    onClick={() => selectRow(index)}
                  >
                    {dataset.sourceRowNumbers[index]}
                  </button>
                </td>
                {dataset.variables.map((variable, columnIndex) => (
                  <SpreadsheetCell
                    key={`${index}-${variable.name}`}
                    rowIndex={index}
                    columnIndex={columnIndex}
                    columnName={variable.name}
                    sourceRowNumber={dataset.sourceRowNumbers[index]}
                    value={row[variable.name]}
                    selected={bounds !== null && index >= bounds.firstRow && index <= bounds.lastRow && columnIndex >= bounds.firstColumn && columnIndex <= bounds.lastColumn}
                    editing={editingCell?.row === index && editingCell.column === columnIndex}
                    navigateOnArrow={editingCell?.row === index && editingCell.column === columnIndex && editingMode === 'replace'}
                    draft={editingCell?.row === index && editingCell.column === columnIndex
                      ? editDraft
                      : row[variable.name] == null ? '' : String(row[variable.name])}
                    onDraftChange={setEditDraft}
                    onStartEditing={startEditing}
                    onBeginDirectEdit={beginDirectEdit}
                    onCommitEdit={commitEdit}
                    onFinishEditing={finishEditing}
                    onEnter={handleEnter}
                    onArrowNavigate={handleArrowNavigate}
                    onCancelEdit={cancelEdit}
                  />
                ))}
              </tr>
              )
            })}
            {visibleEnd < dataset.rows.length && (
              <tr className="virtual-spacer" aria-hidden="true">
                <td colSpan={dataset.variables.length + 1} style={{ height: (dataset.rows.length - visibleEnd) * 30, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
        <div ref={selectionBoxRef} className="spreadsheet-selection-box" aria-hidden="true" />
        </div>
        {contextMenu && (
          <div
            ref={contextMenuRef}
            className="spreadsheet-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            role="menu"
            aria-label={contextMenu.target.kind === 'row' ? 'Row options' : 'Column options'}
            onContextMenu={(event) => event.preventDefault()}
          >
            {rowContext ? (
              <>
                <button role="menuitem" onClick={() => { setContextMenu(null); insertRowAt(rowContext.row) }}>Insert row above</button>
                <button role="menuitem" onClick={() => { setContextMenu(null); insertRowAt(rowContext.row + 1) }}>Insert row below</button>
                <button role="menuitem" onClick={() => { setContextMenu(null); clearRowAt(rowContext.row) }}>Clear row</button>
                <div className="spreadsheet-context-separator" />
                <button className="danger" role="menuitem" onClick={() => { setContextMenu(null); deleteRowAt(rowContext.row) }}>Delete row</button>
              </>
            ) : columnContext ? (
              <>
                <button role="menuitem" onClick={() => { setContextMenu(null); insertColumnAt(columnContext.column) }}>Insert column left</button>
                <button role="menuitem" onClick={() => { setContextMenu(null); insertColumnAt(columnContext.column + 1) }}>Insert column right</button>
                <button role="menuitem" onClick={() => { setContextMenu(null); clearColumnAt(columnContext.column) }}>Clear column</button>
                <div className="spreadsheet-context-separator" />
                <button role="menuitem" onClick={() => {
                  const column = columnContext.column
                  const variable = dataset.variables[column]
                  setContextMenu(null)
                  if (variable) {
                    setSelectedColumn(column)
                    setColumnNameDraft(variable.name)
                    setDefaultValueDraft('')
                    setEditingColumnName(column)
                  }
                }}>Rename column</button>
                <button role="menuitem" onClick={() => {
                  const column = columnContext.column
                  const variable = dataset.variables[column]
                  setContextMenu(null)
                  if (variable) {
                    setSelectedColumn(column)
                    setColumnNameDraft(variable.name)
                    setDefaultValueDraft('')
                  }
                }}>Change variable type</button>
                <div className="spreadsheet-context-separator" />
                <button className="danger" role="menuitem" onClick={() => { setContextMenu(null); deleteColumnAt(columnContext.column) }}>Delete column</button>
              </>
            ) : null}
          </div>
        )}
      </div>
    </main>
  )
}

function BottomPanel({ filteredIndices }: { filteredIndices: number[] }) {
  const state = useAppStore(useShallow((store) => ({
    dataset: store.dataset,
    filters: store.filters,
    search: store.search,
    selectedRows: store.selectedRows,
    chartSelectionRows: store.chartSelectionRows,
    focusedObservation: store.focusedObservation,
    setSearch: store.setSearch,
    setSelectedRows: store.setSelectedRows,
    setFocusedObservation: store.setFocusedObservation,
    addFilter: store.addFilter,
    removeFilter: store.removeFilter,
    clearFilters: store.clearFilters,
  })))
  const dataset = state.dataset
  const [tab, setTab] = useState<'data' | 'filters'>('data')
  const [field, setField] = useState('')
  const [operator, setOperator] = useState<DataFilter['operator']>('contains')
  const [value, setValue] = useState('')
  const [sort, setSort] = useState<{ column: string; direction: SortDirection } | null>(null)
  const [page, setPage] = useState(0)
  const selectedRowSet = useMemo(() => new Set(state.selectedRows), [state.selectedRows])
  const chartSelectionSet = useMemo(() => new Set(state.chartSelectionRows ?? []), [state.chartSelectionRows])
  const tableIndices = useMemo(() => {
    const selectionFiltered = state.chartSelectionRows === null
      ? filteredIndices
      : filteredIndices.filter((index) => chartSelectionSet.has(index))
    return sort ? sortRowIndices(selectionFiltered, dataset?.rows ?? [], sort.column, sort.direction) : selectionFiltered
  }, [chartSelectionSet, dataset?.rows, filteredIndices, sort, state.chartSelectionRows])
  const pageSize = 250
  const pageCount = Math.max(1, Math.ceil(tableIndices.length / pageSize))
  const currentPage = Math.min(page, pageCount - 1)
  const visibleTableIndices = tableIndices.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  if (!dataset) return null

  return (
    <section className="bottom-panel">
      <div className="bottom-tabs">
        <button className={tab === 'data' ? 'active' : ''} onClick={() => setTab('data')}>Data table <span>{tableIndices.length}</span></button>
        <button className={tab === 'filters' ? 'active' : ''} onClick={() => setTab('filters')}><Filter size={14} /> Filters <span>{state.filters.length}</span></button>
        <div className="table-tools">
          <div className="search-box"><Search size={14} /><input value={state.search} onChange={(event) => state.setSearch(event.target.value)} placeholder="Search observations" /></div>
          {state.selectedRows.length > 0 && <span className="selection-count">{state.selectedRows.length} selected</span>}
        </div>
      </div>
      {tab === 'filters' ? (
        <div className="filter-builder">
          <select value={field} onChange={(event) => setField(event.target.value)}><option value="">Choose variable</option>{dataset.variables.map((variable) => <option key={variable.name}>{variable.name}</option>)}</select>
          <select value={operator} onChange={(event) => setOperator(event.target.value as DataFilter['operator'])}><option value="contains">contains</option><option value="equals">equals</option><option value="gt">is greater than</option><option value="lt">is less than</option></select>
          <input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Value" />
          <button className="button" onClick={() => { if (field && value) state.addFilter({ field, operator, value }); setValue('') }}>Add filter</button>
          <button className="text-button" onClick={state.clearFilters}>Clear all</button>
          <div className="active-filters">{state.filters.map((filter, index) => <span key={index}>{filter.field} {filter.operator} {filter.value}<button onClick={() => state.removeFilter(index)}><X size={12} /></button></span>)}</div>
        </div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr>
              <th className="row-number">#</th>
              {dataset.variables.map((variable) => (
                <th key={variable.name} aria-sort={sort?.column === variable.name ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button className="table-sort-button" onClick={() => setSort((current) => current?.column === variable.name
                    ? { column: variable.name, direction: current.direction === 'asc' ? 'desc' : 'asc' }
                    : { column: variable.name, direction: 'asc' })}>
                    {variable.name}{sort?.column === variable.name ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr></thead>
            <tbody>{visibleTableIndices.map((index) => {
              const row = dataset.rows[index]
              return (
              <tr
                key={index}
                data-observation-row={index}
                className={selectedRowSet.has(index) ? 'selected' : ''}
                onClick={() => state.setSelectedRows([index])}
                onDoubleClick={() => {
                  state.setFocusedObservation(index)
                  state.setSelectedRows([index])
                }}
              >
                <td className="row-number">{dataset.sourceRowNumbers[index]}</td>
                {dataset.variables.map((variable) => <td key={variable.name}>{row[variable.name] == null ? <span className="missing">Missing</span> : String(row[variable.name])}</td>)}
              </tr>
              )
            })}</tbody>
          </table>
          {pageCount > 1 && (
            <div className="table-pagination" aria-label="Data table pages">
              <button className="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <span>Page {currentPage + 1} of {pageCount}</span>
              <button className="button" disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)}>Next</button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

const MemoSidebar = memo(Sidebar)
const MemoScatterWorkspace = memo(ScatterWorkspace)
const MemoSpreadsheetWorkspace = memo(SpreadsheetWorkspace)
const MemoBottomPanel = memo(BottomPanel)

function ImportDialog({ open, close }: { open: boolean; close: () => void }) {
  const setDataset = useAppStore((store) => store.setDataset)
  const fileRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  if (!open) return null
  const loadText = () => {
    if (!text.trim()) { setError('Paste a tab-separated or comma-separated spreadsheet range first.'); return }
    try {
      setError('')
      setDataset(parseClipboard(text))
      close()
    } catch (error) {
      setError(error instanceof Error ? `Could not parse pasted data: ${error.message}` : 'Could not parse pasted data.')
    }
  }
  const loadFile = async (file?: File) => {
    if (!file) return
    try {
      setError('')
      const dataset = /\.(xlsx|xls)$/i.test(file.name) ? await parseExcel(file) : await parseCSV(file)
      setDataset(dataset)
      close()
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown import error'
      setError(`Could not read this file: ${reason}`)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header"><div><h2>Import data</h2><p>Paste a spreadsheet range or choose a file</p></div><button className="icon-button" onClick={close}><X size={16} /></button></div>
        <div className="paste-area">
          <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); loadFile(event.dataTransfer.files[0]) }}>
            <FileSpreadsheet size={24} />
            <strong>Drop a CSV or Excel file here</strong>
            <button className="button" onClick={() => fileRef.current?.click()}>Choose file</button>
            <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(event) => loadFile(event.target.files?.[0])} />
          </div>
          <div className="paste-divider"><span>or paste cells</span></div>
          <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder={'Name\tScore\tGroup\nAlice\t72\tExperimental\nBob\t65\tControl'} />
        </div>
        {error && <div className="error-message">{error}</div>}
        <div className="modal-footer"><button className="button" onClick={close}>Cancel</button><button className="button primary" onClick={loadText} disabled={!text.trim()}>Create dataset</button></div>
      </div>
    </div>
  )
}

export default function App() {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [exportError, setExportError] = useState('')
  const [keepChartMounted, setKeepChartMounted] = useState(false)
  const [chartSnapshot, setChartSnapshot] = useState<{
    dataset: Dataset
    filters: DataFilter[]
    search: string
    filteredIndices: number[]
  } | null>(null)
  const mainColumnRef = useRef<HTMLDivElement>(null)
  const [mainColumnHeight, setMainColumnHeight] = useState(1)
  const state = useAppStore(useShallow((store) => ({
    activeTab: store.activeTab,
    dataset: store.dataset,
    filters: store.filters,
    search: store.search,
    sidebarWidth: store.sidebarWidth,
    controlsWidth: store.controlsWidth,
    chartSplit: store.chartSplit,
    canUndo: store.undoStack[store.activeTab].length > 0,
    canRedo: store.redoStack[store.activeTab].length > 0,
    setActiveTab: store.setActiveTab,
    setDataset: store.setDataset,
    setSelectedRows: store.setSelectedRows,
    setSidebarWidth: store.setSidebarWidth,
    setControlsWidth: store.setControlsWidth,
    setChartSplit: store.setChartSplit,
    undo: store.undo,
    redo: store.redo,
    finishHistoryGroup: store.finishHistoryGroup,
  })))
  const workspaceTab = state.activeTab
  const { setActiveTab, setDataset } = state
  const sidebarWidth = state.sidebarWidth
  const controlsWidth = state.controlsWidth
  const chartSplit = state.chartSplit
  const hasDataset = Boolean(state.dataset)
  const deferredSearch = useDeferredValue(state.search)
  const filteredIndices = useMemo(
    () => state.dataset && workspaceTab === 'chart'
      ? getFilteredRowIndices(state.dataset, state.filters, deferredSearch)
      : [],
    [state.dataset, state.filters, deferredSearch, workspaceTab],
  )
  const chartDataset = workspaceTab === 'chart' ? state.dataset : chartSnapshot?.dataset ?? null
  const chartFilteredIndices = workspaceTab === 'chart'
    ? chartSnapshot?.dataset === state.dataset
      && chartSnapshot.filters === state.filters
      && chartSnapshot.search === deferredSearch
      ? chartSnapshot.filteredIndices
      : filteredIndices
    : chartSnapshot?.filteredIndices ?? []
  useLayoutEffect(() => {
    if (!hasDataset || workspaceTab !== 'chart' || !mainColumnRef.current) return
    const node = mainColumnRef.current
    const updateHeight = () => {
      const height = Math.max(1, node.getBoundingClientRect().height)
      setMainColumnHeight((current) => current === height ? current : height)
    }
    const observer = new ResizeObserver(updateHeight)
    observer.observe(node)
    updateHeight()
    return () => observer.disconnect()
  }, [hasDataset, workspaceTab])
  const setControlsWidth = state.setControlsWidth
  const onControlsResize = useCallback(
    (width: number) => setControlsWidth(Math.max(180, Math.min(420, width))),
    [setControlsWidth],
  )

  const openImport = useCallback(() => setDialogOpen(true), [])
  const createBlankSpreadsheet = useCallback(() => {
    setDataset(createBlankDataset())
    setActiveTab('spreadsheet')
  }, [setActiveTab, setDataset])

  const exportData = useCallback((scope: 'complete' | 'selected' | 'filtered' = 'complete') => {
    const dataset = state.dataset
    if (!dataset) return
    let url: string | null = null
    try {
      const selectedRows = useAppStore.getState().selectedRows
      const rows = scope === 'selected'
        ? selectedRows.flatMap((index) => dataset.rows[index] ? [dataset.rows[index]] : [])
        : scope === 'filtered'
          ? getFilteredRowIndices(dataset, state.filters).map((index) => dataset.rows[index])
          : dataset.rows
      const csv = serializeCsv(dataset, rows)
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const downloadUrl = URL.createObjectURL(blob)
      url = downloadUrl
      const link = document.createElement('a')
      link.href = downloadUrl
      link.download = `${dataset.name.replace(/\.[^.]+$/, '')}-export.csv`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0)
      setExportError('')
    } catch (error) {
      if (url) URL.revokeObjectURL(url)
      setExportError(error instanceof Error ? `Could not export data: ${error.message}` : 'Could not export data.')
    }
  }, [setExportError, state.dataset, state.filters])

  const exportChart = useCallback(async () => {
    const plot = document.querySelector('.plot-area .js-plotly-plot') as HTMLElement | null
    if (!plot) {
      setExportError('The chart is not ready to export.')
      return
    }
    try {
      const { default: Plotly } = await import('plotly.js-gl2d-dist-min')
      await Plotly.downloadImage(plot, { format: 'png', filename: 'scatterlab-chart', width: 1200, height: 700 })
      setExportError('')
    } catch (error) {
      setExportError(error instanceof Error ? `Could not export chart: ${error.message}` : 'Could not export chart.')
    }
  }, [])

  useEffect(() => {
    window.addEventListener('scatterlab-paste', openImport)
    window.addEventListener('scatterlab-import', openImport)
    window.addEventListener('scatterlab-export-chart', exportChart)
    window.addEventListener('scatterlab-create-blank', createBlankSpreadsheet)
    return () => {
      window.removeEventListener('scatterlab-paste', openImport)
      window.removeEventListener('scatterlab-import', openImport)
      window.removeEventListener('scatterlab-export-chart', exportChart)
      window.removeEventListener('scatterlab-create-blank', createBlankSpreadsheet)
    }
  }, [openImport, exportChart, createBlankSpreadsheet])

  return (
    <div className="app-shell" style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties} onKeyDown={(event) => {
      if (event.key === 'Escape') state.setSelectedRows([])
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) state.redo(workspaceTab)
        else state.undo(workspaceTab)
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        state.redo(workspaceTab)
      }
      const inSpreadsheet = (event.target as HTMLElement).closest('.spreadsheet-workspace')
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v' && !inSpreadsheet) setDialogOpen(true)
    }}>
      <Header
        onPaste={openImport}
        onImport={openImport}
        onExport={() => exportData('complete')}
        onUndo={() => state.undo(workspaceTab)}
        onRedo={() => state.redo(workspaceTab)}
        canUndo={state.canUndo}
        canRedo={state.canRedo}
      />
      {exportError && <div className="app-error" role="alert">{exportError}<button onClick={() => setExportError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
      <nav className="workspace-tabs" aria-label="Workspace views">
        <button className={workspaceTab === 'chart' ? 'active' : ''} onClick={() => state.setActiveTab('chart')}>
          <BarChart3 size={15} /> Chart
        </button>
        <button className={workspaceTab === 'spreadsheet' ? 'active' : ''} onClick={() => {
          if (workspaceTab === 'chart' && state.dataset) {
            setKeepChartMounted(true)
            setChartSnapshot({
              dataset: state.dataset,
              filters: state.filters,
              search: deferredSearch,
              filteredIndices,
            })
          }
          window.dispatchEvent(new Event('scatterlab-clear-chart-selection'))
          state.setActiveTab('spreadsheet')
        }}>
          <FileSpreadsheet size={15} /> Spreadsheet
        </button>
      </nav>
      <div className="app-body">
        <MemoSidebar />
        <ResizeHandle
          orientation="vertical"
          value={sidebarWidth}
          onResize={(width) => state.setSidebarWidth(Math.max(175, Math.min(360, width)))}
          onResizeEnd={() => state.finishHistoryGroup(workspaceTab)}
          label="Resize variables panel"
        />
        {(workspaceTab === 'chart' || keepChartMounted) && (
          <div
            className="main-column"
            ref={mainColumnRef}
            style={{
              display: workspaceTab === 'chart' ? undefined : 'none',
              gridTemplateRows: hasDataset ? `minmax(240px, ${chartSplit}fr) 8px minmax(140px, ${100 - chartSplit}fr)` : 'minmax(0, 1fr)',
            }}
          >
            <MemoScatterWorkspace
              controlsWidth={controlsWidth}
              onControlsResize={onControlsResize}
              dataset={chartDataset}
              filteredIndices={chartFilteredIndices}
            />
            {workspaceTab === 'chart' && state.dataset && (
              <ResizeHandle
                orientation="horizontal"
                value={mainColumnHeight * chartSplit / 100}
                onResize={(value) => state.setChartSplit(Math.max(25, Math.min(75, value * 100 / mainColumnHeight)))}
                onResizeEnd={() => state.finishHistoryGroup('chart')}
                label="Resize chart and data table"
              />
            )}
            {workspaceTab === 'chart' && state.dataset && <MemoBottomPanel filteredIndices={chartFilteredIndices} />}
          </div>
        )}
        {workspaceTab === 'spreadsheet' && <MemoSpreadsheetWorkspace />}
      </div>
      <ImportDialog open={dialogOpen} close={() => setDialogOpen(false)} />
    </div>
  )
}
