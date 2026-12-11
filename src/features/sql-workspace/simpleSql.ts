import type { Dataset } from '../../types'

export interface SqlResult {
  columns: string[]
  rows: Record<string, unknown>[]
}

function splitList(value: string): string[] {
  const items: string[] = []
  let current = ''
  let quote = ''
  for (const character of value) {
    if ((character === '"' || character === '`' || character === "'") && (!quote || quote === character)) quote = quote ? '' : character
    if (character === ',' && !quote) { items.push(current.trim()); current = ''; continue }
    current += character
  }
  if (current.trim()) items.push(current.trim())
  return items
}

function identifier(value: string): string {
  return value.trim().replace(/^(["`])(.+)\1$/, '$2')
}

function resolveColumn(dataset: Dataset, value: string): string {
  const wanted = identifier(value)
  const exact = dataset.variables.find((variable) => variable.name === wanted)
  const insensitive = dataset.variables.find((variable) => variable.name.toLowerCase() === wanted.toLowerCase())
  if (!exact && !insensitive) throw new Error(`Unknown column: ${wanted}`)
  return (exact ?? insensitive)!.name
}

function valueFor(row: Record<string, unknown>, column: string): unknown { return row[column] }
function numberValue(value: unknown): number { return typeof value === 'number' ? value : Number(value) }

function matchesWhere(row: Record<string, unknown>, dataset: Dataset, clause: string): boolean {
  const match = clause.match(/^(.+?)\s*(>=|<=|!=|=|>|<|contains)\s*(.+)$/i)
  if (!match) throw new Error('WHERE supports: column = value, !=, >, <, >=, <=, or CONTAINS.')
  const column = resolveColumn(dataset, match[1])
  const raw = match[3].trim()
  const expected = /^(['"])(.*)\1$/.test(raw) ? raw.slice(1, -1) : Number.isNaN(Number(raw)) ? raw : Number(raw)
  const actual = valueFor(row, column)
  switch (match[2].toLowerCase()) {
    case '=': return String(actual) === String(expected)
    case '!=': return String(actual) !== String(expected)
    case '>': return numberValue(actual) > numberValue(expected)
    case '<': return numberValue(actual) < numberValue(expected)
    case '>=': return numberValue(actual) >= numberValue(expected)
    case '<=': return numberValue(actual) <= numberValue(expected)
    case 'contains': return String(actual).toLowerCase().includes(String(expected).toLowerCase())
    default: return false
  }
}

function clauses(query: string): Record<string, string> {
  const clean = query.trim().replace(/;$/, '')
  const match = clean.match(/^SELECT\s+([\s\S]+?)\s+FROM\s+([\w-]+)([\s\S]*)$/i)
  if (!match) throw new Error('Use SELECT ... FROM dataset with optional WHERE, GROUP BY, ORDER BY, and LIMIT clauses.')
  const rest = match[3]
  const markers = [...rest.matchAll(/\b(WHERE|GROUP\s+BY|ORDER\s+BY|LIMIT)\b/gi)].map((item) => ({ name: item[1].toUpperCase().replace(/\s+/g, ' '), index: item.index ?? 0 }))
  const result: Record<string, string> = { select: match[1] }
  markers.forEach((marker) => { result[marker.name] = rest.slice(marker.index + marker.name.length).trim().split(/\b(?:WHERE|GROUP\s+BY|ORDER\s+BY|LIMIT)\b/i)[0].trim() })
  return result
}

export function executeSimpleSql(dataset: Dataset, query: string): SqlResult {
  const parsed = clauses(query)
  const selectedRows = dataset.rows.filter((row) => !parsed.WHERE || matchesWhere(row, dataset, parsed.WHERE))
  const groupColumns = parsed['GROUP BY'] ? splitList(parsed['GROUP BY']).map((item) => resolveColumn(dataset, item)) : []
  const expressions = splitList(parsed.select)
  const aggregate = expressions.some((item) => /^(COUNT|AVG|SUM)\s*\(/i.test(item))
  const groups = groupColumns.length
    ? [...new Map(selectedRows.map((row) => [groupColumns.map((column) => String(row[column])).join('\u0000'), selectedRows.filter((candidate) => groupColumns.every((column) => candidate[column] === row[column]))])).values()]
    : aggregate ? [selectedRows] : selectedRows.map((row) => [row])
  const resultRows = groups.map((rows) => {
    const output: Record<string, unknown> = {}
    expressions.forEach((expression) => {
      const aliasMatch = expression.match(/\s+AS\s+(.+)$/i)
      const body = (aliasMatch ? expression.slice(0, aliasMatch.index) : expression).trim()
      const name = aliasMatch ? identifier(aliasMatch[1]) : body.replace(/["`]/g, '')
      const functionMatch = body.match(/^(COUNT|AVG|SUM)\s*\((.*?)\)$/i)
      if (functionMatch) {
        const fn = functionMatch[1].toUpperCase(); const argument = functionMatch[2].trim()
        if (fn === 'COUNT') output[name] = argument === '*' ? rows.length : rows.filter((row) => row[resolveColumn(dataset, argument)] != null).length
        else {
          const values = rows.map((row) => numberValue(row[resolveColumn(dataset, argument)])).filter(Number.isFinite)
          output[name] = values.length ? values.reduce((sum, value) => sum + value, 0) / (fn === 'AVG' ? values.length : 1) : null
          if (fn === 'SUM') output[name] = values.reduce((sum, value) => sum + value, 0)
        }
      } else if (body === '*') dataset.variables.forEach((variable) => { output[variable.name] = rows[0]?.[variable.name] ?? null })
      else { const column = resolveColumn(dataset, body); output[name] = rows[0]?.[column] ?? null }
    })
    return output
  })
  const columns = expressions[0] === '*' ? dataset.variables.map((variable) => variable.name) : expressions.map((expression) => { const alias = expression.match(/\s+AS\s+(.+)$/i); return alias ? identifier(alias[1]) : expression.replace(/["`]/g, '') })
  let limited = resultRows
  if (parsed['ORDER BY']) {
    const order = parsed['ORDER BY'].match(/^(.+?)(?:\s+(ASC|DESC))?$/i); if (!order) throw new Error('Invalid ORDER BY clause.')
    const column = identifier(order[1]); const direction = order[2]?.toUpperCase() === 'DESC' ? -1 : 1
    limited = [...limited].sort((a, b) => String(a[column]).localeCompare(String(b[column]), undefined, { numeric: true }) * direction)
  }
  if (parsed.LIMIT) limited = limited.slice(0, Number(parsed.LIMIT))
  if (!aggregate && !groupColumns.length && expressions[0] !== '*') return { columns, rows: limited }
  return { columns, rows: limited }
}
