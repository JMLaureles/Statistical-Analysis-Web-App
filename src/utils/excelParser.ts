import type { Dataset } from '../types'

type DatasetFactory = (name: string, matrix: unknown[][]) => Dataset

export async function parseExcelFile(file: File, createDataset: DatasetFactory): Promise<Dataset> {
  const XLSX = await import('xlsx')
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) throw new Error('The workbook contains no sheets.')
  const sheet = workbook.Sheets[firstSheetName]
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, raw: true })
  return createDataset(file.name, matrix)
}
