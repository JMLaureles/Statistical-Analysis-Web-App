import Papa from 'papaparse'
import type { DataFilter, Dataset, Variable } from '../types'

const missingValues = new Set(['', 'na', 'n/a', 'null', 'nan', 'undefined'])

export function isMissing(value: unknown) {
  return value == null || missingValues.has(String(value).trim().toLowerCase())
}

export function detectVariable(name: string, rows: Record<string, unknown>[]): Variable {
  let valueCount = 0
  let numericCount = 0
  const uniqueValues = new Set<string>()
  for (const row of rows) {
    const value = row[name]
    if (isMissing(value)) continue
    valueCount += 1
    if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))) {
      numericCount += 1
    }
    uniqueValues.add(String(value))
  }
  const ratio = valueCount ? numericCount / valueCount : 0
  const unique = uniqueValues.size
  const type: Variable['type'] = ratio >= 0.8 ? 'number' : unique <= Math.min(30, Math.max(2, valueCount * 0.2)) ? 'category' : 'text'
  return { name, type, missing: rows.length - valueCount, unique }
}

export function getFilteredRowIndices(dataset: Dataset, filters: DataFilter[], search = ''): number[] {
  const query = search.toLowerCase()
  const preparedFilters = filters.map((filter) => ({
    ...filter,
    normalizedValue: filter.value.toLowerCase(),
    numericValue: Number(filter.value),
  }))
  const indices: number[] = []
  for (let index = 0; index < dataset.rows.length; index += 1) {
    const row = dataset.rows[index]
    if (query) {
      let found = false
      for (const variable of dataset.variables) {
        if (String(row[variable.name] ?? '').toLowerCase().includes(query)) {
          found = true
          break
        }
      }
      if (!found) continue
    }

    let matches = true
    for (const filter of preparedFilters) {
      const value = row[filter.field]
      if (isMissing(value)) {
        matches = false
        break
      }
      if (filter.operator === 'contains' && !String(value).toLowerCase().includes(filter.normalizedValue)) {
        matches = false
        break
      }
      if (filter.operator === 'equals' && String(value).toLowerCase() !== filter.normalizedValue) {
        matches = false
        break
      }
      if (filter.operator === 'gt' && !(Number(value) > filter.numericValue)) {
        matches = false
        break
      }
      if (filter.operator === 'lt' && !(Number(value) < filter.numericValue)) {
        matches = false
        break
      }
    }
    if (matches) indices.push(index)
  }
  return indices
}

export function createDataset(name: string, matrix: unknown[][]): Dataset {
  if (!matrix.length) return { name, rows: [], variables: [], sourceRowNumbers: [] }
  const rawHeaders = matrix[0].map((value, index) => String(value ?? '').trim() || `Column ${index + 1}`)
  const counts = new Map<string, number>()
  const headers = rawHeaders.map((header) => {
    const count = counts.get(header) ?? 0
    counts.set(header, count + 1)
    return count ? `${header} (${count + 1})` : header
  })

  const rows = matrix.slice(1).map((values) => {
    const row: Record<string, unknown> = {}
    headers.forEach((header, index) => {
      const value = values[index]
      if (isMissing(value)) row[header] = null
      else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) row[header] = Number(value)
      else row[header] = value
    })
    return row
  })

  const variables = headers.map((header) => detectVariable(header, rows))
  return { name, rows, variables, sourceRowNumbers: rows.map((_, index) => index + 1) }
}

export function createBlankDataset(): Dataset {
  const rowCount = 50
  const headers = Array.from({ length: 10 }, (_, index) => `Column ${index + 1}`)
  const rows = Array.from({ length: rowCount }, () => {
    const row: Record<string, unknown> = {}
    headers.forEach((header) => { row[header] = null })
    return row
  })

  return {
    name: 'Blank dataset',
    rows,
    variables: headers.map((header) => detectVariable(header, rows)),
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

export function parseClipboard(text: string): Dataset {
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' })
  return createDataset('Pasted dataset', result.data)
}

export function serializeCsv(dataset: Dataset, rows = dataset.rows): string {
  const fields = dataset.variables.map((variable) => variable.name)
  return Papa.unparse({ fields, data: rows.map((row) => fields.map((field) => row[field] ?? '')) })
}

export async function parseCSV(file: File): Promise<Dataset> {
  const text = await file.text()
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' })
  return createDataset(file.name, result.data)
}

export async function parseExcel(file: File): Promise<Dataset> {
  const XLSX = await import('xlsx')
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) throw new Error('The workbook contains no sheets.')
  const sheet = workbook.Sheets[firstSheetName]
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true })
  return createDataset(file.name, matrix)
}
