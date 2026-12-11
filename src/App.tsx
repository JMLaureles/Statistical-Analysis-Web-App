import { lazy, memo, Suspense, useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { X } from 'lucide-react'
import { useAppStore, type WorkspaceTab } from './store'
import type { DataFilter, Dataset } from './types'
import { createBlankDataset, getFilteredRowIndices, parseClipboard, parseCSV, parseExcel, serializeCsv } from './utils/data'
import { ResizeHandle } from './components/common/ResizeHandle'
import { AppHeader } from './components/app-shell/AppHeader'
import { AppSidebar } from './components/app-shell/AppSidebar'
import { ImportDialog } from './components/app-shell/ImportDialog'
import { WorkspaceTabs } from './components/app-shell/WorkspaceTabs'
import { ScatterWorkspace } from './features/chart-workspace/ScatterWorkspace'
import { BottomPanel } from './features/chart-workspace/BottomPanel'
import { SpreadsheetWorkspace } from './features/spreadsheet-workspace/SpreadsheetWorkspace'
import { CaseStudyWorkspace } from './features/case-study/CaseStudyWorkspace'
import { SqlWorkspace } from './features/sql-workspace/SqlWorkspace'
import { DashboardWorkspace } from './features/dashboard-workspace/DashboardWorkspace'
import { ReportWorkspace } from './features/report-workspace/ReportWorkspace'
import { TimeSeriesWorkspace } from './features/time-series/TimeSeriesWorkspace'
import './App.css'

const MemoScatterWorkspace = memo(ScatterWorkspace)
const MemoSpreadsheetWorkspace = memo(SpreadsheetWorkspace)
const MemoBottomPanel = memo(BottomPanel)
const LazyStatisticalAnalysisWorkspace = lazy(async () => ({ default: (await import('./features/statistical-analysis/StatisticalAnalysisWorkspace')).StatisticalAnalysisWorkspace }))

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
  const importPastedData = useCallback((text: string) => {
    setDataset(parseClipboard(text))
  }, [setDataset])
  const importFile = useCallback(async (file: File) => {
    const dataset = /\.(xlsx|xls)$/i.test(file.name) ? await parseExcel(file) : await parseCSV(file)
    setDataset(dataset)
  }, [setDataset])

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

  const handleWorkspaceSelect = useCallback((tab: WorkspaceTab) => {
    const nextTab = tab === 'cleaning' ? 'spreadsheet' : tab
    if (tab !== 'chart' && workspaceTab === 'chart' && state.dataset) {
      setKeepChartMounted(true)
      setChartSnapshot({
        dataset: state.dataset,
        filters: state.filters,
        search: deferredSearch,
        filteredIndices,
      })
    }
    if (nextTab === 'spreadsheet') {
      window.dispatchEvent(new Event('scatterlab-clear-chart-selection'))
    }
    setActiveTab(nextTab)
  }, [deferredSearch, filteredIndices, setActiveTab, state.dataset, state.filters, workspaceTab])

  return (
    <div className="app-shell" style={{ '--sidebar-width': workspaceTab === 'analysis' ? '0px' : `${sidebarWidth}px` } as CSSProperties} onKeyDown={(event) => {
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
      <AppHeader
        onPaste={openImport}
        onImport={openImport}
        onExport={() => exportData('complete')}
        onUndo={() => state.undo(workspaceTab)}
        onRedo={() => state.redo(workspaceTab)}
        canUndo={state.canUndo}
        canRedo={state.canRedo}
      />
      {exportError && <div className="app-error" role="alert">{exportError}<button onClick={() => setExportError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
      <WorkspaceTabs activeTab={workspaceTab} onSelect={handleWorkspaceSelect} />
      <div className={`app-body${workspaceTab === 'analysis' || workspaceTab === 'sql' || workspaceTab === 'dashboard' || workspaceTab === 'report' || workspaceTab === 'time-series' || workspaceTab === 'case-study' ? ' analysis-active' : ''}`}>
        <AppSidebar />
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
              onPasteRequest={openImport}
              onImportRequest={openImport}
              onCreateBlank={createBlankSpreadsheet}
              onExportChart={exportChart}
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
        <div className="main-column" style={{ display: workspaceTab === 'analysis' ? undefined : 'none' }}>
          <Suspense fallback={<div className="workspace-loading" role="status">Loading statistical analysis…</div>}><LazyStatisticalAnalysisWorkspace /></Suspense>
        </div>
        <div className="main-column" style={{ display: workspaceTab === 'case-study' ? undefined : 'none' }}>
          <CaseStudyWorkspace onOpenWorkspace={setActiveTab} />
        </div>
        <div className="main-column" style={{ display: workspaceTab === 'sql' ? undefined : 'none' }}><SqlWorkspace /></div>
        <div className="main-column" style={{ display: workspaceTab === 'dashboard' ? undefined : 'none' }}><DashboardWorkspace /></div>
        <div className="main-column" style={{ display: workspaceTab === 'report' ? undefined : 'none' }}><ReportWorkspace /></div>
        <div className="main-column" style={{ display: workspaceTab === 'time-series' ? undefined : 'none' }}><TimeSeriesWorkspace /></div>
      </div>
      <ImportDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onImportText={importPastedData}
        onImportFile={importFile}
      />
    </div>
  )
}
