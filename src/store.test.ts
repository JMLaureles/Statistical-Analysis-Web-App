import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from './store'
import { createDataset, getFilteredRowIndices } from './utils/data'

const sampleDataset = () => createDataset('sample.csv', [
  ['Name', 'Score', 'Group'],
  ['Alice', '10', 'A'],
  ['Bob', '20', 'B'],
])

describe('workspace history', () => {
  beforeEach(() => {
    useAppStore.setState({ pointSize: 7 })
    const store = useAppStore.getState()
    store.setActiveTab('chart')
    store.setDataset(sampleDataset())
  })

  it('keeps imported data as a non-undoable baseline', () => {
    const store = useAppStore.getState()
    const importedRows = store.dataset?.rows

    store.undo('chart')
    store.undo('spreadsheet')

    expect(useAppStore.getState().dataset?.rows).toBe(importedRows)
    expect(useAppStore.getState().undoStack).toEqual({ chart: [], spreadsheet: [], analysis: [], sql: [], cleaning: [], dashboard: [], report: [], 'time-series': [], 'case-study': [] })
  })

  it('supports an independent analysis workspace history', () => {
    const store = useAppStore.getState()
    store.setActiveTab('analysis')
    store.undo('analysis')
    store.redo('analysis')

    expect(useAppStore.getState().activeTab).toBe('analysis')
    expect(useAppStore.getState().undoStack.analysis).toEqual([])
    expect(useAppStore.getState().redoStack.analysis).toEqual([])
  })

  it('resets both workspace histories when a new dataset is imported', () => {
    const store = useAppStore.getState()
    store.setPointSize(10)
    store.updateCell(0, 'Name', 'Alicia')
    const imported = sampleDataset()
    store.setDataset(imported)

    expect(useAppStore.getState().undoStack).toEqual({ chart: [], spreadsheet: [], analysis: [], sql: [], cleaning: [], dashboard: [], report: [], 'time-series': [], 'case-study': [] })
    store.undo('chart')
    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset).toBe(imported)
  })

  it('keeps an immutable raw baseline separate from working edits', () => {
    const store = useAppStore.getState()

    store.updateCell(0, 'Name', 'Alicia')

    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alicia')
    expect(useAppStore.getState().rawDataset?.rows[0].Name).toBe('Alice')
    expect(useAppStore.getState().rawDataset?.rows).not.toBe(useAppStore.getState().dataset?.rows)

    store.resetWorkingDataset()

    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alice')
    expect(useAppStore.getState().rawDataset?.rows[0].Name).toBe('Alice')
    expect(useAppStore.getState().transformations).toEqual([])
  })

  it('keeps chart and spreadsheet edits isolated when undoing and redoing', () => {
    const store = useAppStore.getState()
    store.updateCell(0, 'Name', 'Alicia')
    store.setPointSize(9)

    store.undo('chart')
    expect(useAppStore.getState().pointSize).toBe(7)
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alicia')

    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alice')

    store.redo('chart')
    expect(useAppStore.getState().pointSize).toBe(9)
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alice')

    store.redo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alicia')
  })

  it('undoes column resizing in spreadsheet history only', () => {
    const store = useAppStore.getState()
    store.setActiveTab('chart')
    store.setColumnWidth('Name', 160)
    store.setColumnWidth('Name', 208)

    expect(useAppStore.getState().undoStack.spreadsheet).toHaveLength(1)
    expect(useAppStore.getState().undoStack.chart).toHaveLength(0)
    expect(useAppStore.getState().columnWidths.Name).toBe(208)

    store.undo('chart')
    expect(useAppStore.getState().columnWidths.Name).toBe(208)
    store.undo('spreadsheet')
    expect(useAppStore.getState().columnWidths.Name).toBeUndefined()
    store.redo('spreadsheet')
    expect(useAppStore.getState().columnWidths.Name).toBe(208)
  })

  it('preserves column width through rename and delete undo/redo', () => {
    const store = useAppStore.getState()
    store.setColumnWidth('Name', 176)
    store.finishHistoryGroup('spreadsheet')
    store.renameColumn('Name', 'Person')

    expect(useAppStore.getState().columnWidths.Person).toBe(176)
    store.undo('spreadsheet')
    expect(useAppStore.getState().columnWidths.Name).toBe(176)

    store.redo('spreadsheet')
    expect(useAppStore.getState().columnWidths.Person).toBe(176)
    store.deleteColumn(0)
    expect(useAppStore.getState().columnWidths.Person).toBeUndefined()
    store.undo('spreadsheet')
    expect(useAppStore.getState().columnWidths.Person).toBe(176)
  })

  it('makes chart selection, group options, and drawings undoable', () => {
    const store = useAppStore.getState()
    store.setChartSelection([1])
    store.setGroupPalette('sunset')
    store.setChartDrawings([{ type: 'line', x0: 1, y0: 2, x1: 3, y1: 4 }])
    store.finishHistoryGroup('chart')

    expect(useAppStore.getState().chartSelectionRows).toEqual([1])
    expect(useAppStore.getState().groupPalette).toBe('sunset')
    expect(useAppStore.getState().chartDrawings).toHaveLength(1)

    store.undo('chart')
    expect(useAppStore.getState().chartDrawings).toEqual([])
    store.undo('chart')
    expect(useAppStore.getState().groupPalette).toBe('viridis')
    store.undo('chart')
    expect(useAppStore.getState().chartSelectionRows).toBeNull()
  })

  it('clears chart selection and drawings when importing a new dataset', () => {
    const store = useAppStore.getState()
    store.setChartSelection([1])
    store.setChartDrawings([{ type: 'rect', x0: 1, y0: 1, x1: 2, y1: 2 }])
    store.setDataset(sampleDataset())

    expect(useAppStore.getState().chartSelectionRows).toBeNull()
    expect(useAppStore.getState().chartDrawings).toEqual([])
  })

  it('shows all groups as a single undoable chart change', () => {
    const store = useAppStore.getState()
    store.toggleHiddenGroup('A')
    store.toggleHiddenGroup('B')
    store.showAllGroups()

    expect(useAppStore.getState().hiddenGroups).toEqual([])
    store.undo('chart')
    expect(useAppStore.getState().hiddenGroups).toEqual(['A', 'B'])
  })

  it('propagates spreadsheet edits to chart filters without sharing history', () => {
    const store = useAppStore.getState()
    store.addFilter({ field: 'Score', operator: 'gt', value: '15' })
    const afterFilter = useAppStore.getState()
    const initialDataset = afterFilter.dataset
    if (!initialDataset) throw new Error('Expected the test dataset to be initialized')
    expect(getFilteredRowIndices(initialDataset, afterFilter.filters)).toEqual([1])

    store.setActiveTab('spreadsheet')
    store.updateCell(0, 'Score', '30')
    const updated = useAppStore.getState()
    if (!updated.dataset) throw new Error('Expected spreadsheet edits to retain the dataset')
    expect(getFilteredRowIndices(updated.dataset, updated.filters)).toEqual([0, 1])

    store.setActiveTab('chart')
    store.undo('chart')
    expect(useAppStore.getState().filters).toEqual([])
    expect(useAppStore.getState().dataset?.rows[0].Score).toBe(30)

    store.setActiveTab('spreadsheet')
    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Score).toBe(10)
  })

  it('groups consecutive edits to the same cell into one undo step', () => {
    const store = useAppStore.getState()
    store.updateCell(0, 'Name', 'Alicia')
    store.updateCell(0, 'Name', 'Ally')

    expect(useAppStore.getState().undoStack.spreadsheet).toHaveLength(1)

    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alice')
    expect(useAppStore.getState().historySelection).toEqual({ row: 0, column: 0 })
    store.redo('spreadsheet')
    expect(useAppStore.getState().historySelection).toEqual({ row: 0, column: 0 })
  })

  it('restores the edited cell after undoing and redoing a bulk paste', () => {
    const store = useAppStore.getState()
    store.pasteCells(1, 2, [['Control']])

    store.undo('spreadsheet')
    expect(useAppStore.getState().historySelection).toEqual({ row: 1, column: 2 })

    store.redo('spreadsheet')
    expect(useAppStore.getState().historySelection).toEqual({ row: 1, column: 2 })
  })

  it('keeps manually selected variable types through edits and history', () => {
    const store = useAppStore.getState()
    store.setVariableType('Score', 'category')
    store.updateCell(0, 'Score', 'not numeric')

    expect(useAppStore.getState().dataset?.variables[1]).toMatchObject({
      name: 'Score',
      type: 'category',
      typeOverride: true,
    })
    expect(useAppStore.getState().dataset?.rows[0].Score).toBe('not numeric')

    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Score).toBe(10)
    expect(useAppStore.getState().dataset?.variables[1].type).toBe('category')

    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.variables[1]).toMatchObject({
      type: 'number',
    })
    expect(useAppStore.getState().dataset?.variables[1].typeOverride).toBeUndefined()

    store.redo('spreadsheet')
    expect(useAppStore.getState().dataset?.variables[1].type).toBe('category')
  })

  it('returns a manually typed variable to inferred classification without changing values', () => {
    const store = useAppStore.getState()
    store.setVariableType('Name', 'number')
    store.setVariableType('Name', null)

    expect(useAppStore.getState().dataset?.variables[0].type).toBe('category')
    expect(useAppStore.getState().dataset?.variables[0].typeOverride).toBeUndefined()
    expect(useAppStore.getState().dataset?.rows[0].Name).toBe('Alice')
  })

  it('fills missing values using the column type and supports undo', () => {
    const store = useAppStore.getState()
    store.setDataset(createDataset('missing.csv', [
      ['Age', 'Note'],
      ['', 'n/a'],
      ['24', 'ok'],
    ]))

    store.fillMissingValues('Age', '0')
    store.fillMissingValues('Note', 'Unknown')
    let dataset = useAppStore.getState().dataset
    expect(dataset?.rows[0]).toEqual({ Age: 0, Note: 'Unknown' })
    expect(dataset?.variables.map(({ missing }) => missing)).toEqual([0, 0])

    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Note).toBeNull()
    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows[0].Age).toBeNull()

    store.fillMissingValues('Age', '  ')
    dataset = useAppStore.getState().dataset
    expect(dataset?.rows[0].Age).toBeNull()
  })

  it('pastes cells beyond existing columns and rows', () => {
    const store = useAppStore.getState()
    store.pasteCells(2, 3, [['30', 'C']])

    const dataset = useAppStore.getState().dataset
    expect(dataset?.variables.map(({ name }) => name)).toEqual([
      'Name', 'Score', 'Group', 'Column 4', 'Column 5',
    ])
    expect(dataset?.rows[2]).toMatchObject({ 'Column 4': 30, 'Column 5': 'C' })
    expect(dataset?.sourceRowNumbers).toEqual([1, 2, 3])
  })

  it('inserts and deletes rows and columns while preserving selection and chart references', () => {
    const store = useAppStore.getState()
    store.setActiveTab('spreadsheet')
    store.addFilter({ field: 'Score', operator: 'gt', value: '10' })
    store.setSelectedRows([1])
    store.insertRow(1)

    let updated = useAppStore.getState()
    expect(updated.dataset?.rows).toHaveLength(3)
    expect(updated.dataset?.rows[1]).toEqual({ Name: null, Score: null, Group: null })
    expect(updated.selectedRows).toEqual([2])

    store.insertColumn(1)
    updated = useAppStore.getState()
    expect(updated.dataset?.variables.map(({ name }) => name)).toEqual([
      'Name', 'New column', 'Score', 'Group',
    ])
    expect(updated.dataset?.rows[0]['New column']).toBeNull()

    store.deleteColumn(2)
    updated = useAppStore.getState()
    expect(updated.dataset?.variables.map(({ name }) => name)).toEqual(['Name', 'New column', 'Group'])
    expect(updated.xVar).toBe('')
    expect(updated.filters).toEqual([])

    store.deleteRow(1)
    updated = useAppStore.getState()
    expect(updated.dataset?.rows).toHaveLength(2)
    expect(updated.selectedRows).toEqual([1])
  })

  it('undoes and redoes bulk paste and clear operations as separate steps', () => {
    const store = useAppStore.getState()
    const original = useAppStore.getState().dataset
    store.pasteCells(0, 1, [['11', 'C'], ['22', 'D']])
    expect(useAppStore.getState().dataset?.rows.slice(0, 2)).toMatchObject([
      { Score: 11, Group: 'C' },
      { Score: 22, Group: 'D' },
    ])
    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows).toEqual(original?.rows)
    store.redo('spreadsheet')

    store.clearCells(0, 1, 1, 2)
    expect(useAppStore.getState().dataset?.rows.slice(0, 2)).toMatchObject([
      { Score: null, Group: null },
      { Score: null, Group: null },
    ])
    store.undo('spreadsheet')
    expect(useAppStore.getState().dataset?.rows.slice(0, 2)).toMatchObject([
      { Score: 11, Group: 'C' },
      { Score: 22, Group: 'D' },
    ])
  })
})
