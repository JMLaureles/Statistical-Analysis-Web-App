import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import Papa from 'papaparse'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../store'
import { isMissing } from '../../utils/data'

type SpreadsheetContextTarget = { kind: 'row'; row: number } | { kind: 'column'; column: number }
type SpreadsheetContextMenuState = { x: number; y: number; target: SpreadsheetContextTarget }
function getSpreadsheetCellCoordinates(target: EventTarget): { row: number; column: number } | null {
  if (!(target instanceof HTMLElement)) return null
  const cell = target.closest<HTMLElement>('[data-cell-row][data-cell-column]')
  if (!cell) return null
  return { row: Number(cell.dataset.cellRow), column: Number(cell.dataset.cellColumn) }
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

export function SpreadsheetWorkspace() {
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