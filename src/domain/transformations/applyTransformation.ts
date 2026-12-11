import type { Dataset } from '../../types'
import { detectVariable, getFilteredRowIndices, isMissing } from '../../utils/data'
import type { TransformationStep } from './types'

function refresh(dataset: Dataset, rows: Record<string, unknown>[], variables = dataset.variables): Dataset {
  return { ...dataset, rows, variables: variables.map((variable) => ({ ...detectVariable(variable.name, rows), ...(variable.typeOverride ? { type: variable.type, typeOverride: true } : {}) })) }
}

function numericValues(dataset: Dataset, column: string): number[] {
  return dataset.rows.map((row) => Number(row[column])).filter(Number.isFinite)
}

function fillValue(dataset: Dataset, column: string, strategy: string, fallback: unknown): unknown {
  if (strategy === 'value') return fallback
  const values = numericValues(dataset, column)
  if (strategy === 'mean') return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback
  if (strategy === 'median') {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted.length ? sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2 : fallback
  }
  const counts = new Map<string, { value: unknown; count: number }>()
  dataset.rows.filter((row) => !isMissing(row[column])).forEach((row) => { const key = String(row[column]); const entry = counts.get(key); counts.set(key, { value: row[column], count: (entry?.count ?? 0) + 1 }) })
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.value ?? fallback
}

export function applyTransformation(dataset: Dataset, step: TransformationStep): Dataset {
  if (!step.enabled) return dataset
  const parameters = step.parameters
  switch (step.type) {
    case 'fill-missing': {
      const column = String(parameters.column); const value = fillValue(dataset, column, String(parameters.strategy ?? 'value'), parameters.value)
      return refresh(dataset, dataset.rows.map((row) => isMissing(row[column]) ? { ...row, [column]: value } : row))
    }
    case 'replace-values': {
      const column = String(parameters.column)
      const fromValue = String(parameters.fromValue ?? '')
      const toValue = parameters.toValue ?? null
      return refresh(dataset, dataset.rows.map((row) => String(row[column] ?? '') === fromValue ? { ...row, [column]: toValue } : row))
    }
    case 'rename-column': {
      const column = String(parameters.column); const newName = String(parameters.newName)
      return { ...dataset, variables: dataset.variables.map((variable) => variable.name === column ? { ...variable, name: newName } : variable), rows: dataset.rows.map((row) => { const next = { ...row }; if (column in next) { next[newName] = next[column]; delete next[column] } return next }) }
    }
    case 'change-type': {
      const column = String(parameters.column); const dataType = String(parameters.dataType)
      const rows = dataset.rows.map((row) => ({ ...row, [column]: dataType === 'number' ? (isMissing(row[column]) || !Number.isFinite(Number(row[column])) ? null : Number(row[column])) : dataType === 'text' ? (isMissing(row[column]) ? null : String(row[column])) : row[column] }))
      return refresh(dataset, rows)
    }
    case 'remove-duplicates': {
      const columns = (parameters.columns as string[] | undefined) ?? dataset.variables.map((variable) => variable.name)
      const seen = new Set<string>(); const keep = dataset.rows.map((row) => { const key = columns.map((column) => JSON.stringify(row[column])).join('|'); if (seen.has(key)) return false; seen.add(key); return true })
      return refresh({ ...dataset, sourceRowNumbers: dataset.sourceRowNumbers.filter((_, index) => keep[index]) }, dataset.rows.filter((_, index) => keep[index]))
    }
    case 'filter-rows': {
      const filter = parameters.filter as { field: string; operator: 'contains' | 'equals' | 'gt' | 'lt'; value: string }
      const indices = new Set(getFilteredRowIndices(dataset, [filter]))
      return refresh({ ...dataset, sourceRowNumbers: dataset.sourceRowNumbers.filter((_, index) => indices.has(index)) }, dataset.rows.filter((_, index) => indices.has(index)))
    }
    case 'remove-columns': {
      const columns = new Set((parameters.columns as string[] | undefined) ?? [])
      return { ...dataset, variables: dataset.variables.filter((variable) => !columns.has(variable.name)), rows: dataset.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !columns.has(name)))) }
    }
    case 'drop-missing-rows': {
      const columns = (parameters.columns as string[] | undefined) ?? [String(parameters.column)]
      const keep = dataset.rows.map((row) => columns.every((column) => !isMissing(row[column])))
      return refresh({ ...dataset, sourceRowNumbers: dataset.sourceRowNumbers.filter((_, index) => keep[index]) }, dataset.rows.filter((_, index) => keep[index]))
    }
    case 'trim-text': {
      const column = String(parameters.column)
      return refresh(dataset, dataset.rows.map((row) => typeof row[column] === 'string' ? { ...row, [column]: row[column].trim() } : row))
    }
    case 'normalize-category': {
      const column = String(parameters.column)
      const casing = String(parameters.casing ?? 'lower')
      return refresh(dataset, dataset.rows.map((row) => {
        if (isMissing(row[column])) return row
        const text = String(row[column]).trim()
        return { ...row, [column]: casing === 'upper' ? text.toUpperCase() : text.toLowerCase() }
      }))
    }
    default: return dataset
  }
}

export function replayTransformations(dataset: Dataset, steps: readonly TransformationStep[]): Dataset {
  return steps.reduce((current, step) => applyTransformation(current, step), dataset)
}
