import { useMemo, useState } from 'react'
import { Filter, Search, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import type { DataFilter } from '../../types'
import { useAppStore } from '../../store'
import { sortRowIndices, type SortDirection } from '../../utils/chart'

export function BottomPanel({ filteredIndices }: { filteredIndices: number[] }) {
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
