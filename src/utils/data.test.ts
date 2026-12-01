import { describe, expect, it } from 'vitest'
import { createBlankDataset, createDataset, getFilteredRowIndices, parseCSV, parseExcel, serializeCsv } from './data'

describe('dataset utilities', () => {
  it('preserves the first row as headers and normalizes numeric and missing values', () => {
    const dataset = createDataset('sample.csv', [
      ['Name', 'Score', 'Group'],
      ['Alice', '10', 'A'],
      ['Bob', '', 'B'],
    ])

    expect(dataset.variables.map(({ name }) => name)).toEqual(['Name', 'Score', 'Group'])
    expect(dataset.rows).toEqual([
      { Name: 'Alice', Score: 10, Group: 'A' },
      { Name: 'Bob', Score: null, Group: 'B' },
    ])
  })

  it('creates a blank dataset with 50 rows and 10 empty columns', () => {
    const dataset = createBlankDataset()

    expect(dataset.rows).toHaveLength(50)
    expect(dataset.variables.map(({ name }) => name)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Column ${index + 1}`),
    )
    expect(dataset.rows[0]).toEqual(Object.fromEntries(
      dataset.variables.map(({ name }) => [name, null]),
    ))
    expect(dataset.sourceRowNumbers).toEqual(Array.from({ length: 50 }, (_, index) => index + 1))
  })

  it('applies search and filters together without matching missing values', () => {
    const dataset = createDataset('sample.csv', [
      ['Name', 'Score', 'Group'],
      ['Alice', '10', 'A'],
      ['Alina', '', 'A'],
      ['Bob', '20', 'B'],
    ])

    expect(getFilteredRowIndices(dataset, [
      { field: 'Group', operator: 'equals', value: 'a' },
      { field: 'Score', operator: 'gt', value: '5' },
    ], 'ali')).toEqual([0])
  })

  it('imports CSV and Excel files using the same normalized dataset shape', async () => {
    const csvDataset = await parseCSV(new File([
      'Name,Score,Group\nAlice,10,A\nBob,20,B',
    ], 'sample.csv'))
    const XLSX = await import('xlsx')
    const workbook = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Name', 'Score', 'Group'],
      ['Alice', 10, 'A'],
      ['Bob', 20, 'B'],
    ])
    XLSX.utils.book_append_sheet(workbook, sheet, 'Data')
    const excelFile = new File([
      XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }),
    ], 'sample.xlsx')
    const excelDataset = await parseExcel(excelFile)

    expect(excelDataset.rows).toEqual(csvDataset.rows)
    expect(excelDataset.variables.map(({ name, type }) => [name, type]))
      .toEqual(csvDataset.variables.map(({ name, type }) => [name, type]))
  })

  it('exports complete and selected rows as round-trippable CSV', async () => {
    const dataset = createDataset('sample.csv', [
      ['Name', 'Note', 'Score'],
      ['Alice', 'uses commas, and "quotes"', '10'],
      ['Bob', 'plain text', '20'],
    ])
    const fullCsv = serializeCsv(dataset)
    const selectedCsv = serializeCsv(dataset, [dataset.rows[1]])

    expect(await parseCSV(new File([fullCsv], 'export.csv'))).toMatchObject({
      rows: dataset.rows,
      variables: dataset.variables,
    })
    expect(await parseCSV(new File([selectedCsv], 'selected.csv'))).toMatchObject({
      rows: [dataset.rows[1]],
    })
  })
})
