import type { Dataset } from '../../types'
import { isMissing } from '../../utils/values'

export interface ColumnQualitySummary {
  name: string
  missing: number
  unique: number
  type: Dataset['variables'][number]['type']
}

export interface DatasetQualityProfile {
  rowCount: number
  columnCount: number
  missingCells: number
  duplicateRows: number
  blankRows: number
  invalidNumberCells: number
  constantColumns: string[]
  columns: ColumnQualitySummary[]
}

export function profileDataset(dataset: Dataset): DatasetQualityProfile {
  const columns = dataset.variables.map((variable) => ({
    name: variable.name,
    missing: dataset.rows.reduce((count, row) => count + (isMissing(row[variable.name]) ? 1 : 0), 0),
    unique: new Set(dataset.rows.filter((row) => !isMissing(row[variable.name])).map((row) => String(row[variable.name]))).size,
    type: variable.type,
  }))
  const rowKeys = dataset.rows.map((row) => JSON.stringify(dataset.variables.map((variable) => row[variable.name] ?? null)))
  const frequencies = new Map<string, number>()
  rowKeys.forEach((key) => frequencies.set(key, (frequencies.get(key) ?? 0) + 1))
  const duplicateRows = [...frequencies.values()].reduce((count, frequency) => count + Math.max(0, frequency - 1), 0)
  const blankRows = dataset.rows.filter((row) => dataset.variables.every((variable) => isMissing(row[variable.name]))).length
  const invalidNumberCells = dataset.variables.filter((variable) => variable.type === 'number').reduce((count, variable) => count + dataset.rows.filter((row) => !isMissing(row[variable.name]) && !Number.isFinite(Number(row[variable.name]))).length, 0)
  const constantColumns = columns.filter((column) => column.unique <= 1 && column.missing < dataset.rows.length).map((column) => column.name)
  return {
    rowCount: dataset.rows.length,
    columnCount: dataset.variables.length,
    missingCells: columns.reduce((count, column) => count + column.missing, 0),
    duplicateRows,
    blankRows,
    invalidNumberCells,
    constantColumns,
    columns,
  }
}

