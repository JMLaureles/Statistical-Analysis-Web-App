import { create } from 'zustand'
import type { DataFilter, Dataset } from './types'
import { detectVariable, isMissing } from './utils/data'
import { cloneDataset } from './domain/datasets/snapshots'
import type { TransformationStep } from './domain/transformations/types'
import type { CaseStudyProgress } from './domain/projects/types'
import { applyTransformation } from './domain/transformations/applyTransformation'
import { replayTransformations } from './domain/transformations/applyTransformation'

export interface AppState {
  activeTab: WorkspaceTab
  dataset: Dataset | null
  caseStudyProgress: CaseStudyProgress | null
  /** Immutable import baseline. `dataset` remains the current working copy. */
  rawDataset: Dataset | null
  transformations: TransformationStep[]
  xVar: string
  yVar: string
  groupVar: string
  labelVar: string
  sizeVar: string
  shapeVar: string
  selectedRows: number[]
  chartSelectionRows: number[] | null
  focusedObservation: number | null
  chartDrawings: Partial<Plotly.Shape>[]
  hiddenGroups: string[]
  highlightGroups: string[]
  groupPalette: 'viridis' | 'ocean' | 'sunset'
  filters: DataFilter[]
  search: string
  pointSize: number
  opacity: number
  markerBorder: boolean
  columnWidths: Record<string, number>
  sidebarWidth: number
  controlsWidth: number
  chartSplit: number
  undoStack: HistoryStacks
  redoStack: HistoryStacks
  undoKey: Record<WorkspaceTab, string | null>
  undoAt: Record<WorkspaceTab, number>
  historySelection: SpreadsheetCellPosition | null
  setActiveTab: (tab: WorkspaceTab) => void
  setDataset: (dataset: Dataset) => void
  setCaseStudyProgress: (progress: CaseStudyProgress | null) => void
  resetWorkingDataset: () => void
  replayTransformations: () => void
  setTransformations: (steps: TransformationStep[]) => void
  applyTransformation: (step: TransformationStep) => void
  setXVar: (value: string) => void
  setYVar: (value: string) => void
  setGroupVar: (value: string) => void
  setLabelVar: (value: string) => void
  setSizeVar: (value: string) => void
  setShapeVar: (value: string) => void
  setSelectedRows: (rows: number[]) => void
  setChartSelection: (rows: number[] | null) => void
  setFocusedObservation: (row: number | null) => void
  setChartDrawings: (drawings: Partial<Plotly.Shape>[]) => void
  setGroupPalette: (palette: AppState['groupPalette']) => void
  showAllGroups: () => void
  toggleHiddenGroup: (group: string) => void
  toggleHighlightGroup: (group: string) => void
  setSearch: (value: string) => void
  setPointSize: (value: number) => void
  setOpacity: (value: number) => void
  setMarkerBorder: (value: boolean) => void
  setColumnWidth: (column: string, width: number) => void
  setSidebarWidth: (value: number) => void
  setControlsWidth: (value: number) => void
  setChartSplit: (value: number) => void
  undo: (tab: WorkspaceTab) => void
  redo: (tab: WorkspaceTab) => void
  finishHistoryGroup: (tab: WorkspaceTab) => void
  removeFilter: (index: number) => void
  addFilter: (filter: DataFilter) => void
  clearFilters: () => void
  updateCell: (rowIndex: number, column: string, value: string) => void
  fillMissingValues: (column: string, value: string) => void
  setVariableType: (column: string, type: Dataset['variables'][number]['type'] | null) => void
  pasteCells: (startRow: number, startColumn: number, values: string[][]) => void
  clearCells: (rowStart: number, rowEnd: number, columnStart: number, columnEnd: number) => void
  renameColumn: (oldName: string, newName: string) => void
  addRow: () => void
  addColumn: () => void
  insertRow: (rowIndex: number) => void
  insertColumn: (columnIndex: number) => void
  deleteRow: (rowIndex: number) => void
  deleteColumn: (columnIndex: number) => void
}

export type WorkspaceTab = 'chart' | 'spreadsheet' | 'analysis' | 'sql' | 'cleaning' | 'dashboard' | 'report' | 'time-series' | 'case-study'

type HistoryStateKey =
  | 'dataset' | 'xVar' | 'yVar' | 'groupVar' | 'labelVar' | 'sizeVar' | 'shapeVar'
  | 'chartSelectionRows' | 'chartDrawings' | 'hiddenGroups' | 'highlightGroups' | 'groupPalette'
  | 'filters' | 'search' | 'pointSize' | 'opacity' | 'markerBorder' | 'columnWidths'
  | 'sidebarWidth' | 'controlsWidth' | 'chartSplit'

type HistorySnapshot = Partial<Pick<AppState, HistoryStateKey>>
type SpreadsheetCellPosition = { row: number; column: number }
type HistoryEntry = { before: HistorySnapshot; after: HistorySnapshot; selection?: SpreadsheetCellPosition }
type HistoryStacks = Record<WorkspaceTab, HistoryEntry[]>

const historyStateKeys = new Set<HistoryStateKey>([
  'dataset', 'xVar', 'yVar', 'groupVar', 'labelVar', 'sizeVar', 'shapeVar',
  'chartSelectionRows', 'chartDrawings', 'hiddenGroups', 'highlightGroups', 'groupPalette',
  'filters', 'search', 'pointSize', 'opacity', 'markerBorder', 'columnWidths',
  'sidebarWidth', 'controlsWidth', 'chartSplit',
])

function snapshotFields(state: AppState, fields: Partial<AppState>): HistorySnapshot {
  const snapshot: HistorySnapshot = {}
  for (const key of Object.keys(fields)) {
    if (historyStateKeys.has(key as HistoryStateKey)) {
      Object.assign(snapshot, { [key]: state[key as HistoryStateKey] })
    }
  }
  return snapshot
}

function emptyHistory(): HistoryStacks {
  return { chart: [], spreadsheet: [], analysis: [], sql: [], cleaning: [], dashboard: [], report: [], 'time-series': [], 'case-study': [] }
}

function refreshVariable(variable: Dataset['variables'][number], rows: Dataset['rows']) {
  const detected = detectVariable(variable.name, rows)
  return variable.typeOverride
    ? { ...detected, type: variable.type, typeOverride: true }
    : detected
}

function getUniqueColumnName(variables: Dataset['variables']) {
  const baseName = 'New column'
  const names = new Set(variables.map((variable) => variable.name))
  let name = baseName
  let suffix = 2
  while (names.has(name)) name = `${baseName} ${suffix++}`
  return name
}

function historyEntryForFields(entry: HistoryEntry, keys: HistoryStateKey[]): HistoryEntry {
  const before: HistorySnapshot = {}
  const after: HistorySnapshot = {}
  for (const key of keys) {
    Object.assign(before, { [key]: entry.before[key] })
    Object.assign(after, { [key]: entry.after[key] })
  }
  return { before, after, selection: entry.selection }
}

export const useAppStore = create<AppState>((set, get) => {
  const commit = (
    tab: WorkspaceTab,
    update: (state: AppState) => Partial<AppState>,
    key?: string,
    selection?: SpreadsheetCellPosition,
    groupUntilFinished = false,
  ) => {
    const now = Date.now()
    set((state) => {
      const requestedChanges = update(state)
      const changes: Partial<AppState> = {}
      for (const [key, value] of Object.entries(requestedChanges)) {
        if (!Object.is(state[key as keyof AppState], value)) Object.assign(changes, { [key]: value })
      }
      if (Object.keys(changes).length === 0) return state
      const before = snapshotFields(state, changes)
      const after = snapshotFields({ ...state, ...changes }, changes)
      const previousHistory = state.undoStack[tab]
      const grouped = Boolean(key && state.undoKey[tab] === key
        && (groupUntilFinished || now - state.undoAt[tab] < 1000))
      const lastEntry = previousHistory[previousHistory.length - 1]
      const entry = grouped && lastEntry
        ? { before: lastEntry.before, after: { ...lastEntry.after, ...after }, selection: selection ?? lastEntry.selection }
        : { before, after, selection }
      return {
        ...changes,
        undoStack: {
          ...state.undoStack,
          [tab]: grouped ? [...previousHistory.slice(0, -1), entry] : [...previousHistory, entry].slice(-50),
        },
        redoStack: { ...state.redoStack, [tab]: [] },
        undoKey: { ...state.undoKey, [tab]: key ?? null },
        undoAt: { ...state.undoAt, [tab]: now },
        historySelection: null,
      }
    })
  }

  return ({
  activeTab: 'chart',
  dataset: null,
  caseStudyProgress: null,
  rawDataset: null,
  transformations: [],
  xVar: '',
  yVar: '',
  groupVar: '',
  labelVar: '',
  sizeVar: '',
  shapeVar: '',
  selectedRows: [],
  chartSelectionRows: null,
  focusedObservation: null,
  chartDrawings: [],
  hiddenGroups: [],
  highlightGroups: [],
  groupPalette: 'viridis',
  filters: [],
  search: '',
  pointSize: 7,
  opacity: 0.72,
  markerBorder: false,
  columnWidths: {},
  sidebarWidth: 238,
  controlsWidth: 220,
  chartSplit: 58,
  undoStack: emptyHistory(),
  redoStack: emptyHistory(),
  undoKey: { chart: null, spreadsheet: null, analysis: null, sql: null, cleaning: null, dashboard: null, report: null, 'time-series': null, 'case-study': null },
  undoAt: { chart: 0, spreadsheet: 0, analysis: 0, sql: 0, cleaning: 0, dashboard: 0, report: 0, 'time-series': 0, 'case-study': 0 },
  historySelection: null,
  setActiveTab: (activeTab) => set({ activeTab }),
  setCaseStudyProgress: (caseStudyProgress) => set({ caseStudyProgress }),
  setDataset: (dataset) => {
    const numeric = dataset.variables.filter((variable) => variable.type === 'number')
    const categorical = dataset.variables.filter((variable) => variable.type === 'category')
    set({
      dataset,
      caseStudyProgress: null,
      rawDataset: cloneDataset(dataset),
      transformations: [],
      xVar: numeric[0]?.name ?? '',
      yVar: numeric[1]?.name ?? '',
      groupVar: categorical[0]?.name ?? '',
      labelVar: dataset.variables[0]?.name ?? '',
      sizeVar: '',
      shapeVar: '',
      selectedRows: [],
      chartSelectionRows: null,
      focusedObservation: null,
      chartDrawings: [],
      hiddenGroups: [],
      highlightGroups: [],
      filters: [],
      search: '',
      columnWidths: {},
      undoStack: emptyHistory(),
      redoStack: emptyHistory(),
      undoKey: { chart: null, spreadsheet: null, analysis: null, sql: null, cleaning: null, dashboard: null, report: null, 'time-series': null, 'case-study': null },
      undoAt: { chart: 0, spreadsheet: 0, analysis: 0, sql: 0, cleaning: 0, dashboard: 0, report: 0, 'time-series': 0, 'case-study': 0 },
      historySelection: null,
    })
  },
  resetWorkingDataset: () => {
    const rawDataset = get().rawDataset
    if (!rawDataset) return
    set({ dataset: cloneDataset(rawDataset), transformations: [] })
  },
  replayTransformations: () => set((state) => state.rawDataset ? ({ dataset: replayTransformations(state.rawDataset, state.transformations) }) : state),
  setTransformations: (transformations) => set({ transformations: [...transformations] }),
  applyTransformation: (step) => set((state) => {
    if (!state.dataset) return state
    const dataset = applyTransformation(state.dataset, step)
    return { dataset, transformations: [...state.transformations, step] }
  }),
  setXVar: (value) => commit(get().activeTab, () => ({ xVar: value }), 'x-axis'),
  setYVar: (value) => commit(get().activeTab, () => ({ yVar: value }), 'y-axis'),
  setGroupVar: (value) => commit(get().activeTab, () => ({ groupVar: value }), 'group-variable'),
  setLabelVar: (value) => commit(get().activeTab, () => ({ labelVar: value }), 'label-variable'),
  setSizeVar: (value) => commit(get().activeTab, () => ({ sizeVar: value }), 'size-variable'),
  setShapeVar: (value) => commit(get().activeTab, () => ({ shapeVar: value }), 'shape-variable'),
  setSelectedRows: (rows) => set({ selectedRows: rows }),
  setChartSelection: (rows) => commit('chart', () => ({ chartSelectionRows: rows }), 'chart-selection'),
  setFocusedObservation: (focusedObservation) => set({ focusedObservation }),
  setChartDrawings: (drawings) => commit('chart', () => ({ chartDrawings: drawings }), 'chart-drawings', undefined, true),
  setGroupPalette: (groupPalette) => commit('chart', () => ({ groupPalette }), 'group-palette'),
  showAllGroups: () => commit('chart', () => ({ hiddenGroups: [] })),
  toggleHiddenGroup: (group) => commit(get().activeTab, (state) => ({ hiddenGroups: state.hiddenGroups.includes(group) ? state.hiddenGroups.filter((item) => item !== group) : [...state.hiddenGroups, group] }), `hidden-group:${group}`),
  toggleHighlightGroup: (group) => commit(get().activeTab, (state) => ({ highlightGroups: state.highlightGroups.includes(group) ? state.highlightGroups.filter((item) => item !== group) : [...state.highlightGroups, group] }), `highlight-group:${group}`),
  setSearch: (value) => commit(get().activeTab, () => ({ search: value }), 'search'),
  setPointSize: (value) => commit(get().activeTab, () => ({ pointSize: value }), 'point-size'),
  setOpacity: (value) => commit(get().activeTab, () => ({ opacity: value }), 'opacity'),
  setMarkerBorder: (value) => commit(get().activeTab, () => ({ markerBorder: value }), 'marker-border'),
  setColumnWidth: (column, width) => commit('spreadsheet', (state) => {
    if (!state.dataset?.variables.some((variable) => variable.name === column)) return {}
    const nextWidth = Math.max(64, Math.min(640, width))
    if (!Number.isFinite(nextWidth) || (state.columnWidths[column] ?? 128) === nextWidth) return {}
    return { columnWidths: { ...state.columnWidths, [column]: nextWidth } }
  }, `column-width:${column}`, undefined, true),
  setSidebarWidth: (value) => commit(get().activeTab, () => ({ sidebarWidth: value }), 'sidebar-width'),
  setControlsWidth: (value) => commit(get().activeTab, () => ({ controlsWidth: value }), 'controls-width'),
  setChartSplit: (value) => commit(get().activeTab, () => ({ chartSplit: value }), 'chart-split'),
  undo: (tab) => set((state) => {
    const stack = state.undoStack[tab]
    if (stack.length === 0) return state
    const previous = stack[stack.length - 1]
    const restorableKeys = (Object.keys(previous.before) as HistoryStateKey[])
      .filter((key) => Object.is(state[key], previous.after[key]))
    if (restorableKeys.length === 0) {
      return {
        undoStack: { ...state.undoStack, [tab]: stack.slice(0, -1) },
        undoKey: { ...state.undoKey, [tab]: null },
        undoAt: { ...state.undoAt, [tab]: 0 },
        historySelection: previous.selection ?? null,
      }
    }
    const reversible = historyEntryForFields(previous, restorableKeys)
    return {
      ...reversible.before,
      undoStack: { ...state.undoStack, [tab]: stack.slice(0, -1) },
      redoStack: { ...state.redoStack, [tab]: [...state.redoStack[tab], reversible].slice(-50) },
      undoKey: { ...state.undoKey, [tab]: null },
      undoAt: { ...state.undoAt, [tab]: 0 },
      historySelection: previous.selection ?? null,
    }
  }),
  redo: (tab) => set((state) => {
    const stack = state.redoStack[tab]
    if (stack.length === 0) return state
    const next = stack[stack.length - 1]
    const restorableKeys = (Object.keys(next.after) as HistoryStateKey[])
      .filter((key) => Object.is(state[key], next.before[key]))
    if (restorableKeys.length === 0) {
      return {
        redoStack: { ...state.redoStack, [tab]: stack.slice(0, -1) },
        undoKey: { ...state.undoKey, [tab]: null },
        undoAt: { ...state.undoAt, [tab]: 0 },
        historySelection: next.selection ?? null,
      }
    }
    const reversible = historyEntryForFields(next, restorableKeys)
    return {
      ...reversible.after,
      redoStack: { ...state.redoStack, [tab]: stack.slice(0, -1) },
      undoStack: { ...state.undoStack, [tab]: [...state.undoStack[tab], reversible].slice(-50) },
      undoKey: { ...state.undoKey, [tab]: null },
      undoAt: { ...state.undoAt, [tab]: 0 },
      historySelection: next.selection ?? null,
    }
  }),
  finishHistoryGroup: (tab) => set((state) => ({
    undoKey: { ...state.undoKey, [tab]: null },
    undoAt: { ...state.undoAt, [tab]: 0 },
  })),
  addFilter: (filter) => commit('chart', (state) => ({ filters: [...state.filters, filter] })),
  clearFilters: () => commit('chart', (state) => state.filters.length ? ({ filters: [] }) : ({})),
  removeFilter: (index) => commit('chart', (state) => index < 0 || index >= state.filters.length
    ? {}
    : ({ filters: state.filters.filter((_, filterIndex) => filterIndex !== index) })),
  setVariableType: (column, type) => {
    const columnIndex = get().dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
    commit('spreadsheet', (state) => {
      const dataset = state.dataset
      const variableIndex = dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
      if (!dataset || variableIndex < 0) return {}
      const variables = [...dataset.variables]
      const variable = variables[variableIndex]
      if (type === null) {
        if (!variable.typeOverride) return {}
        variables[variableIndex] = detectVariable(column, dataset.rows)
      } else {
        if (variable.typeOverride && variable.type === type) return {}
        variables[variableIndex] = { ...variable, type, typeOverride: true }
      }
      return { dataset: { ...dataset, variables } }
    }, undefined, columnIndex < 0 ? undefined : { row: 0, column: columnIndex })
  },
  updateCell: (rowIndex, column, value) => {
    const columnIndex = get().dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
    commit('spreadsheet', (state) => {
      const dataset = state.dataset
      const variableIndex = dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
      const currentRow = dataset?.rows[rowIndex]
      if (!dataset || !currentRow || variableIndex < 0) return {}
      const variable = dataset.variables[variableIndex]
      let parsed: unknown = value
      if (value.trim() === '') parsed = null
      else if (variable.type === 'number') {
        const number = Number(value)
        parsed = Number.isFinite(number) ? number : value
      }
      if (Object.is(currentRow[column], parsed)) return {}
      const rows = [...dataset.rows]
      rows[rowIndex] = { ...currentRow, [column]: parsed }
      const variables = [...dataset.variables]
      variables[variableIndex] = refreshVariable(variable, rows)
      return {
        dataset: {
          ...dataset,
          rows,
          variables,
        },
      }
    }, `cell:${rowIndex}:${column}`, columnIndex < 0 ? undefined : { row: rowIndex, column: columnIndex })
  },
  fillMissingValues: (column, value) => {
    const columnIndex = get().dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
    commit('spreadsheet', (state) => {
      const dataset = state.dataset
      const variableIndex = dataset?.variables.findIndex((variable) => variable.name === column) ?? -1
      if (!dataset || variableIndex < 0 || value.trim() === '') return {}
      const variable = dataset.variables[variableIndex]
      const parsed = variable.type === 'number' && Number.isFinite(Number(value)) ? Number(value) : value
      let updated = false
      const rows = dataset.rows.map((row) => {
        if (!isMissing(row[column])) return row
        updated = true
        return { ...row, [column]: parsed }
      })
      if (!updated) return {}
      const variables = [...dataset.variables]
      variables[variableIndex] = refreshVariable(variable, rows)
      return { dataset: { ...dataset, rows, variables } }
    }, `fill-missing:${column}`, columnIndex < 0 ? undefined : { row: 0, column: columnIndex })
  },
  pasteCells: (startRow, startColumn, values) => commit('spreadsheet', (state) => {
    if (!state.dataset || values.length === 0 || startRow < 0 || startColumn < 0) return {}
    const dataset = state.dataset
    const variables = [...dataset.variables]
    const pasteWidth = values.reduce((width, row) => Math.max(width, row.length), 0)
    while (variables.length < startColumn + pasteWidth) {
      let name = `Column ${variables.length + 1}`
      while (variables.some((variable) => variable.name === name)) name = `${name} (2)`
      variables.push({ name, type: 'text', missing: dataset.rows.length, unique: 0 })
    }

    const addedVariables = variables.slice(dataset.variables.length)
    const rows = addedVariables.length
      ? dataset.rows.map((row) => ({ ...row, ...Object.fromEntries(addedVariables.map(({ name }) => [name, null])) }))
      : [...dataset.rows]
    const sourceRowNumbers = [...dataset.sourceRowNumbers]
    let nextSourceRow = (sourceRowNumbers[sourceRowNumbers.length - 1] ?? 0) + 1
    const originalRowCount = rows.length
    while (rows.length < startRow + values.length) {
      const row: Record<string, unknown> = {}
      variables.forEach((variable) => { row[variable.name] = null })
      rows.push(row)
      sourceRowNumbers.push(nextSourceRow++)
    }

    const touchedColumns = new Set(addedVariables.map(({ name }) => name))
    if (rows.length > originalRowCount) variables.forEach(({ name }) => touchedColumns.add(name))
    values.forEach((pasteRow, rowOffset) => {
      const rowIndex = startRow + rowOffset
      const updatedRow = { ...rows[rowIndex] }
      let changed = false
      pasteRow.forEach((value, columnOffset) => {
        const variable = variables[startColumn + columnOffset]
        if (!variable) return
        const text = value.trim()
        const number = Number(text)
        const parsed = text === '' ? null : Number.isFinite(number) ? number : value
        if (!Object.is(updatedRow[variable.name], parsed)) {
          updatedRow[variable.name] = parsed
          changed = true
          touchedColumns.add(variable.name)
        }
      })
      if (changed) rows[rowIndex] = updatedRow
    })

    if (touchedColumns.size === 0 && rows.length === dataset.rows.length) return {}
    return {
      dataset: {
        ...dataset,
        rows,
        variables: variables.map((variable) => touchedColumns.has(variable.name)
          ? refreshVariable(variable, rows)
          : variable),
        sourceRowNumbers,
      },
    }
  }, undefined, { row: startRow, column: startColumn }),
  clearCells: (rowStart, rowEnd, columnStart, columnEnd) => commit('spreadsheet', (state) => {
    const dataset = state.dataset
    if (!dataset || rowStart < 0 || columnStart < 0 || rowStart > rowEnd || columnStart > columnEnd) return {}
    const rows = [...dataset.rows]
    const touchedColumns = new Set<string>()
    for (let rowIndex = rowStart; rowIndex <= Math.min(rowEnd, rows.length - 1); rowIndex += 1) {
      const row = rows[rowIndex]
      let cleared: Record<string, unknown> | null = null
      for (let columnIndex = columnStart; columnIndex <= Math.min(columnEnd, dataset.variables.length - 1); columnIndex += 1) {
        const name = dataset.variables[columnIndex].name
        if (row[name] == null) continue
        cleared ??= { ...row }
        cleared[name] = null
        touchedColumns.add(name)
      }
      if (cleared) rows[rowIndex] = cleared
    }
    if (touchedColumns.size === 0) return {}
    return {
      dataset: {
        ...dataset,
        rows,
        variables: dataset.variables.map((variable) => touchedColumns.has(variable.name)
          ? refreshVariable(variable, rows)
          : variable),
      },
    }
  }, undefined, { row: rowStart, column: columnStart }),
  renameColumn: (oldName, newName) => {
    const columnIndex = get().dataset?.variables.findIndex((variable) => variable.name === oldName) ?? -1
    commit('spreadsheet', (state) => {
    if (!state.dataset || !newName.trim() || oldName === newName) return {}
    let finalName = newName.trim()
    if (finalName === oldName) return {}
    const existingNames = new Set(state.dataset.variables.map((variable) => variable.name).filter((name) => name !== oldName))
    const baseName = finalName
    let suffix = 2
    while (existingNames.has(finalName)) finalName = `${baseName} (${suffix++})`
    const rows = state.dataset.rows.map((row) => {
      const renamed = { ...row }
      renamed[finalName] = renamed[oldName]
      delete renamed[oldName]
      return renamed
    })
    const replaceAssignment = (assignment: string) => assignment === oldName ? finalName : assignment
    return {
      dataset: {
        ...state.dataset,
        rows,
        variables: state.dataset.variables.map((variable) => variable.name === oldName
          ? { ...variable, name: finalName }
          : variable),
      },
      xVar: replaceAssignment(state.xVar),
      yVar: replaceAssignment(state.yVar),
      groupVar: replaceAssignment(state.groupVar),
      labelVar: replaceAssignment(state.labelVar),
      sizeVar: replaceAssignment(state.sizeVar),
      shapeVar: replaceAssignment(state.shapeVar),
      ...(state.columnWidths[oldName] === undefined
        ? {}
        : {
            columnWidths: {
              ...Object.fromEntries(Object.entries(state.columnWidths).filter(([name]) => name !== oldName)),
              [finalName]: state.columnWidths[oldName],
            },
          }),
    }
    }, undefined, columnIndex < 0 ? undefined : { row: 0, column: columnIndex })
  },
  addRow: () => {
    const dataset = get().dataset
    commit('spreadsheet', (state) => {
      if (!state.dataset) return {}
      const row: Record<string, unknown> = {}
      state.dataset.variables.forEach((variable) => { row[variable.name] = null })
      const rows = [...state.dataset.rows, row]
      const nextRowNumber = (state.dataset.sourceRowNumbers[state.dataset.sourceRowNumbers.length - 1] ?? 0) + 1
      return {
        dataset: {
          ...state.dataset,
          rows,
          sourceRowNumbers: [...state.dataset.sourceRowNumbers, nextRowNumber],
          variables: state.dataset.variables.map((variable) => ({ ...variable, missing: variable.missing + 1 })),
        },
      }
    }, undefined, dataset ? { row: dataset.rows.length, column: 0 } : undefined)
  },
  addColumn: () => {
    const dataset = get().dataset
    commit('spreadsheet', (state) => {
      if (!state.dataset) return {}
      const name = getUniqueColumnName(state.dataset.variables)
      const rows = state.dataset.rows.map((row) => ({ ...row, [name]: null }))
      return {
        dataset: {
          ...state.dataset,
          rows,
          variables: [...state.dataset.variables, { name, type: 'category', missing: rows.length, unique: 0 }],
        },
      }
    }, undefined, dataset ? { row: 0, column: dataset.variables.length } : undefined)
  },
  insertRow: (rowIndex) => {
    const dataset = get().dataset
    const index = Math.max(0, Math.min(dataset?.rows.length ?? 0, rowIndex))
    commit('spreadsheet', (state) => {
      if (!state.dataset) return {}
      const row: Record<string, unknown> = {}
      state.dataset.variables.forEach((variable) => { row[variable.name] = null })
      const rows = [
        ...state.dataset.rows.slice(0, index),
        row,
        ...state.dataset.rows.slice(index),
      ]
      const nextRowNumber = state.dataset.sourceRowNumbers.reduce((maximum, value) => Math.max(maximum, value), 0) + 1
      const sourceRowNumbers = [
        ...state.dataset.sourceRowNumbers.slice(0, index),
        nextRowNumber,
        ...state.dataset.sourceRowNumbers.slice(index),
      ]
      return {
        dataset: {
          ...state.dataset,
          rows,
          sourceRowNumbers,
          variables: state.dataset.variables.map((variable) => ({ ...variable, missing: variable.missing + 1 })),
        },
        selectedRows: state.selectedRows.map((selectedRow) => selectedRow >= index ? selectedRow + 1 : selectedRow),
      }
    }, undefined, dataset ? { row: index, column: 0 } : undefined)
  },
  insertColumn: (columnIndex) => {
    const dataset = get().dataset
    const index = Math.max(0, Math.min(dataset?.variables.length ?? 0, columnIndex))
    commit('spreadsheet', (state) => {
      if (!state.dataset) return {}
      const name = getUniqueColumnName(state.dataset.variables)
      const rows = state.dataset.rows.map((row) => ({ ...row, [name]: null }))
      const variable = { name, type: 'category' as const, missing: rows.length, unique: 0 }
      return {
        dataset: {
          ...state.dataset,
          rows,
          variables: [
            ...state.dataset.variables.slice(0, index),
            variable,
            ...state.dataset.variables.slice(index),
          ],
        },
      }
    }, undefined, dataset ? { row: 0, column: index } : undefined)
  },
  deleteRow: (rowIndex) => commit('spreadsheet', (state) => {
    if (!state.dataset || rowIndex < 0 || rowIndex >= state.dataset.rows.length) return {}
    const rows = state.dataset.rows.filter((_, index) => index !== rowIndex)
    return {
      dataset: {
        ...state.dataset,
        rows,
        sourceRowNumbers: state.dataset.sourceRowNumbers.filter((_, index) => index !== rowIndex),
        variables: state.dataset.variables.map((variable) => refreshVariable(variable, rows)),
      },
      selectedRows: state.selectedRows
        .filter((index) => index !== rowIndex)
        .map((index) => index > rowIndex ? index - 1 : index),
    }
  }, undefined, { row: rowIndex, column: 0 }),
  deleteColumn: (columnIndex) => commit('spreadsheet', (state) => {
    if (!state.dataset || columnIndex < 0 || columnIndex >= state.dataset.variables.length) return {}
    const columnName = state.dataset.variables[columnIndex].name
    const rows = state.dataset.rows.map((row) => {
      const nextRow = { ...row }
      delete nextRow[columnName]
      return nextRow
    })
    const clearAssignment = (assignment: string) => assignment === columnName ? '' : assignment
    const groupWasDeleted = state.groupVar === columnName
    return {
      dataset: {
        ...state.dataset,
        rows,
        variables: state.dataset.variables.filter((_, index) => index !== columnIndex),
      },
      xVar: clearAssignment(state.xVar),
      yVar: clearAssignment(state.yVar),
      groupVar: clearAssignment(state.groupVar),
      labelVar: clearAssignment(state.labelVar),
      sizeVar: clearAssignment(state.sizeVar),
      shapeVar: clearAssignment(state.shapeVar),
      filters: state.filters.filter((filter) => filter.field !== columnName),
      hiddenGroups: groupWasDeleted ? [] : state.hiddenGroups,
      highlightGroups: groupWasDeleted ? [] : state.highlightGroups,
      ...(state.columnWidths[columnName] === undefined
        ? {}
        : {
            columnWidths: Object.fromEntries(
              Object.entries(state.columnWidths).filter(([name]) => name !== columnName),
            ),
          }),
    }
  }, undefined, { row: 0, column: columnIndex }),
  })
})
