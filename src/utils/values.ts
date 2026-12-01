const missingValues = new Set(['', 'na', 'n/a', 'null', 'nan', 'undefined'])

export function isMissing(value: unknown): boolean {
  return value == null || missingValues.has(String(value).trim().toLowerCase())
}
