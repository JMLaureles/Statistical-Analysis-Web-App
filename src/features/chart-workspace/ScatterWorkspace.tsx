import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  BarChart3, ClipboardPaste, Download, Eye, EyeOff,
  FileSpreadsheet, FolderOpen, RotateCcw, Settings, X,
} from 'lucide-react'
import { useAppStore } from '../../store'
import type { Dataset } from '../../types'
import { getGroupColor, naturalCompare, scalePointSizes } from '../../utils/chart'
import { ResizeHandle } from '../../components/common/ResizeHandle'

const shapes = ['circle', 'square', 'diamond', 'triangle-up', 'cross', 'star']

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

export function ScatterWorkspace({
  controlsWidth,
  onControlsResize,
  dataset,
  filteredIndices,
  onPasteRequest,
  onImportRequest,
  onCreateBlank,
  onExportChart,
}: {
  controlsWidth: number
  onControlsResize: (width: number) => void
  dataset: Dataset | null
  filteredIndices: number[]
  onPasteRequest: () => void
  onImportRequest: () => void
  onCreateBlank: () => void
  onExportChart: () => void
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

  const resetZoom = useCallback(() => {
    setAxisRanges({ x: null, y: null })
    setResetRevision((revision) => revision + 1)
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
            <button className="button primary" onClick={onPasteRequest}><ClipboardPaste size={16} /> Paste spreadsheet</button>
            <button className="button" onClick={onImportRequest}><FolderOpen size={16} /> Import file</button>
            <button className="button" aria-label="Create blank spreadsheet with 50 rows and 10 columns" onClick={onCreateBlank}><FileSpreadsheet size={16} /> Blank (50 x 10)</button>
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
          <button className="button reset-zoom" title="Reset zoom to fit all points" onClick={resetZoom}><RotateCcw size={14} /> Reset zoom</button>
          <button className="icon-button" title="Export chart" onClick={onExportChart}><Download size={16} /></button>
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