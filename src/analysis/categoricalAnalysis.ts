import { isMissing } from '../utils/values'
import { chiSquareDistributionSurvivalPValue, logGamma } from './distributions'
import { analysisRegistry } from './registry'
import { createAnalysisValidationResult } from './validation'
import type {
  AnalysisComputationContext,
  AnalysisDefinition,
  AnalysisInput,
  AnalysisIssue,
  AnalysisResult,
  AnalysisResultTable,
  AnalysisValidationResult,
} from './types'

export const CATEGORICAL_ANALYSIS_IDS = {
  goodnessOfFit: 'categorical.chi-square-goodness-of-fit',
  independence: 'categorical.chi-square-independence',
  fisherExact: 'categorical.fisher-exact',
} as const

const probabilitySumTolerance = 1e-10
const approximationWarningFraction = 0.2

export interface GoodnessOfFitCategory {
  label: string
  observed: number
  expectedProbability: number
}

export interface GoodnessOfFitCalculation {
  sampleSize: number
  statistic: number
  degreesOfFreedom: number
  pValue: number
  effectSize: number
  rows: readonly {
    label: string
    observed: number
    expected: number
    standardizedResidual: number | null
  }[]
  excludedZeroExpectedCategories: readonly string[]
}

export interface ChiSquareIndependenceCalculation {
  sampleSize: number
  statistic: number
  degreesOfFreedom: number
  pValue: number
  effectSize: number
  effectSizeName: 'Phi coefficient' | "Cramér's V"
  rowTotals: readonly number[]
  columnTotals: readonly number[]
  expected: readonly (readonly number[])[]
  standardizedResiduals: readonly (readonly (number | null)[])[]
  activeRowCount: number
  activeColumnCount: number
  minimumExpectedFrequency: number
  cellsBelowFive: number
  activeCellCount: number
  hasExpectedBelowOne: boolean
}

export interface FisherExactCalculation {
  pValue: number
  oddsRatio: number | null
  oddsRatioLabel: string
  probabilityUnderflow: boolean
}

interface ExpectedDistributionEntry {
  label: string
  probability: number
}

function issue(code: string, message: string, severity: 'error' | 'warning' = 'error'): AnalysisIssue {
  return { code, message, severity }
}

export function normalizeCategoryValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return null
}

function categoryValueIsValid(value: unknown, type: 'category' | 'text'): boolean {
  if (type === 'text') return typeof value === 'string'
  return typeof value === 'string'
    || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))
}

function selectedVariableNames(input: AnalysisInput): string[] {
  return Object.values(input.variables ?? {}).flatMap((names) => names)
}

function validateCategoricalValues(
  input: AnalysisInput,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  const variableTypes = new Map(input.dataset.variables.map(({ name, type }) => [name, type]))
  const invalidCounts = new Map<string, { count: number; firstRowIndex: number }>()
  const candidateIndices = input.rowIndices ?? input.dataset.rows.map((_, index) => index)

  for (const rowIndex of candidateIndices) {
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= input.dataset.rows.length) continue
    const row = input.dataset.rows[rowIndex]
    for (const name of selectedVariableNames(input)) {
      const type = variableTypes.get(name)
      if (type !== 'category' && type !== 'text') continue
      const value = row[name]
      if (isMissing(value) || categoryValueIsValid(value, type)) continue
      const previous = invalidCounts.get(name)
      invalidCounts.set(name, {
        count: (previous?.count ?? 0) + 1,
        firstRowIndex: previous?.firstRowIndex ?? rowIndex,
      })
    }
  }

  const errors = [...invalidCounts].map(([name, invalid]) => issue(
    'invalid-categorical-value',
    `Variable "${name}" contains ${invalid.count} invalid categorical value(s); the first is at row ${invalid.firstRowIndex + 1}.`,
  ))
  return createAnalysisValidationResult(errors, [], {
    completeCaseRowIndices: baseValidation?.completeCaseRowIndices,
    missingObservationCount: baseValidation?.missingObservationCount,
  })
}

function rawSelectedRows(input: AnalysisInput): number[] {
  const candidates = input.rowIndices ?? input.dataset.rows.map((_, index) => index)
  return candidates.filter((rowIndex) => Number.isInteger(rowIndex)
    && rowIndex >= 0
    && rowIndex < input.dataset.rows.length)
}

function parseExpectedDistribution(
  source: string,
  equalProportions: boolean,
): { entries: ExpectedDistributionEntry[]; error?: string } {
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length === 0) {
    return { entries: [], error: 'List the expected categories and proportions before running the goodness-of-fit test.' }
  }

  const entries: ExpectedDistributionEntry[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const separator = equalProportions ? -1 : line.lastIndexOf('=')
    const label = (equalProportions ? line : line.slice(0, separator)).trim()
    const normalizedLabel = normalizeCategoryValue(label)
    if (!normalizedLabel) {
      return { entries: [], error: 'Each expected category must have a non-empty label.' }
    }
    if (seen.has(normalizedLabel)) {
      return { entries: [], error: `Expected category "${normalizedLabel}" is duplicated after trimming whitespace.` }
    }
    seen.add(normalizedLabel)

    if (equalProportions) {
      entries.push({ label: normalizedLabel, probability: 1 / lines.length })
      continue
    }
    if (separator <= 0 || separator === line.length - 1) {
      return { entries: [], error: `Use one "category = probability" entry per line; invalid entry: "${line}".` }
    }
    const probabilityText = line.slice(separator + 1).trim()
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(probabilityText)) {
      return { entries: [], error: `Expected probability for "${normalizedLabel}" must be a decimal number.` }
    }
    const probability = Number(probabilityText)
    if (!Number.isFinite(probability) || probability < 0) {
      return { entries: [], error: `Expected probability for "${normalizedLabel}" must be a finite non-negative number.` }
    }
    entries.push({ label: normalizedLabel, probability })
  }

  if (!equalProportions) {
    const probabilitySum = entries.reduce((total, entry) => total + entry.probability, 0)
    if (!Number.isFinite(probabilitySum) || Math.abs(probabilitySum - 1) > probabilitySumTolerance) {
      return { entries: [], error: `Expected probabilities must sum to 1 (tolerance ${probabilitySumTolerance}).` }
    }
  }
  if (entries.filter(({ probability }) => probability > 0).length < 2) {
    return { entries: [], error: 'At least two categories must have positive expected probabilities.' }
  }
  return { entries }
}

function distinctCategories(
  input: AnalysisInput,
  variableName: string,
  rowIndices: readonly number[],
): string[] {
  const categories = new Set<string>()
  for (const rowIndex of rowIndices) {
    const value = input.dataset.rows[rowIndex][variableName]
    if (isMissing(value)) continue
    const label = normalizeCategoryValue(value)
    if (label !== null) categories.add(label)
  }
  return [...categories]
}

function validateGoodnessOfFitInput(
  input: AnalysisInput,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  const errors: AnalysisIssue[] = []
  const categoryName = input.variables.category?.[0]
  const distribution = input.parameters?.expectedDistribution
  const equalProportions = input.parameters?.equalProportions === true
  if (typeof distribution !== 'string') {
    errors.push(issue('invalid-expected-distribution', 'Expected categories and probabilities must be provided as text.'))
  } else {
    const parsed = parseExpectedDistribution(distribution, equalProportions)
    if (parsed.error) errors.push(issue('invalid-expected-distribution', parsed.error))
    else if (categoryName) {
      const observed = distinctCategories(input, categoryName, rawSelectedRows(input))
      const expected = new Set(parsed.entries.map(({ label }) => label))
      const unlisted = observed.filter((label) => !expected.has(label))
      if (unlisted.length > 0) {
        errors.push(issue(
          'unlisted-observed-categories',
          `Expected distribution is missing observed category/categories: ${unlisted.join(', ')}. Add each category explicitly.`,
        ))
      }
      const counts = new Map<string, number>()
      for (const rowIndex of baseValidation?.completeCaseRowIndices ?? []) {
        const label = normalizeCategoryValue(input.dataset.rows[rowIndex][categoryName])
        if (label !== null) counts.set(label, (counts.get(label) ?? 0) + 1)
      }
      const positiveObservedAtZeroExpected = parsed.entries
        .filter(({ label, probability }) => probability === 0 && (counts.get(label) ?? 0) > 0)
        .map(({ label }) => label)
      if (positiveObservedAtZeroExpected.length > 0) {
        errors.push(issue(
          'observed-category-zero-expectation',
          `Observed category/categories have zero expected probability: ${positiveObservedAtZeroExpected.join(', ')}. A finite Pearson chi-square contribution is undefined.`,
        ))
      }
    }
  }
  return createAnalysisValidationResult(errors)
}

function buildContingencyTable(
  input: AnalysisInput,
  rowVariable: string,
  columnVariable: string,
  context: AnalysisComputationContext,
): { rowLabels: string[]; columnLabels: string[]; observed: number[][] } {
  const rowLabels = distinctCategories(input, rowVariable, rawSelectedRows(input))
  const columnLabels = distinctCategories(input, columnVariable, rawSelectedRows(input))
  const rowIndex = new Map(rowLabels.map((label, index) => [label, index]))
  const columnIndex = new Map(columnLabels.map((label, index) => [label, index]))
  const observed = rowLabels.map(() => columnLabels.map(() => 0))
  for (const datasetRowIndex of context.completeCaseRowIndices) {
    const row = input.dataset.rows[datasetRowIndex]
    const rowLabel = normalizeCategoryValue(row[rowVariable])
    const columnLabel = normalizeCategoryValue(row[columnVariable])
    if (rowLabel === null || columnLabel === null) continue
    const rowPosition = rowIndex.get(rowLabel)
    const columnPosition = columnIndex.get(columnLabel)
    if (rowPosition === undefined || columnPosition === undefined) continue
    observed[rowPosition][columnPosition] += 1
  }
  return { rowLabels, columnLabels, observed }
}

function validateContingency(
  input: AnalysisInput,
  baseValidation: AnalysisValidationResult | undefined,
  method: 'chi-square' | 'fisher',
): AnalysisValidationResult {
  const errors: AnalysisIssue[] = []
  const rowVariable = input.variables.rows?.[0]
  const columnVariable = input.variables.columns?.[0]
  if (!rowVariable || !columnVariable) return createAnalysisValidationResult(errors)
  const completeRows = baseValidation?.completeCaseRowIndices ?? []
  const table = buildContingencyTable(input, rowVariable, columnVariable, {
    completeCaseRowIndices: completeRows,
    missingObservationCount: baseValidation?.missingObservationCount ?? 0,
  })
  const activeRows = table.observed.filter((row) => row.some((count) => count > 0)).length
  const activeColumns = table.columnLabels.filter((_, column) => table.observed.some((row) => row[column] > 0)).length
  if (activeRows < 2 || activeColumns < 2) {
    errors.push(issue(
      'degenerate-contingency-table',
      'At least two categories with positive margins are required for each variable.',
    ))
  }
  if (method === 'fisher' && (table.rowLabels.length !== 2 || table.columnLabels.length !== 2
    || activeRows !== 2 || activeColumns !== 2)) {
    errors.push(issue(
      'fisher-requires-two-by-two',
      'Fisher’s exact test requires exactly two observed categories for each variable, with positive row and column margins.',
    ))
  }
  return createAnalysisValidationResult(errors)
}

function validateCategoricalInput(
  input: AnalysisInput,
  definition: AnalysisDefinition,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  void definition
  return validateCategoricalValues(input, baseValidation)
}

export function calculateChiSquareGoodnessOfFit(
  categories: readonly GoodnessOfFitCategory[],
): GoodnessOfFitCalculation {
  if (categories.length < 2) throw new RangeError('Goodness-of-fit requires at least two expected categories.')
  const labels = new Set<string>()
  let sampleSize = 0
  let statistic = 0
  const rows = categories.map(({ label, observed, expectedProbability }) => {
    if (!label || labels.has(label)) throw new RangeError('Goodness-of-fit category labels must be unique and non-empty.')
    labels.add(label)
    if (!Number.isInteger(observed) || observed < 0
      || !Number.isFinite(expectedProbability) || expectedProbability < 0) {
      throw new RangeError('Observed counts must be non-negative integers and probabilities must be finite and non-negative.')
    }
    sampleSize += observed
    return { label, observed, expectedProbability, expected: 0, standardizedResidual: null as number | null }
  })
  const probabilitySum = rows.reduce((total, row) => total + row.expectedProbability, 0)
  if (Math.abs(probabilitySum - 1) > probabilitySumTolerance) {
    throw new RangeError(`Expected probabilities must sum to 1 within ${probabilitySumTolerance}.`)
  }
  if (sampleSize < 1) throw new RangeError('Goodness-of-fit requires at least one observation.')

  let positiveExpectedCategories = 0
  const excludedZeroExpectedCategories: string[] = []
  for (const row of rows) {
    row.expected = sampleSize * row.expectedProbability
    if (row.expectedProbability === 0) {
      if (row.observed > 0) {
        throw new RangeError(`Category "${row.label}" has positive observed count and zero expected probability.`)
      }
      excludedZeroExpectedCategories.push(row.label)
      continue
    }
    positiveExpectedCategories += 1
    const difference = row.observed - row.expected
    statistic += difference * difference / row.expected
    row.standardizedResidual = difference / Math.sqrt(row.expected)
  }
  if (positiveExpectedCategories < 2) {
    throw new RangeError('At least two categories must have positive expected counts.')
  }
  if (!Number.isFinite(statistic)) throw new RangeError('The goodness-of-fit statistic is not finite.')
  const degreesOfFreedom = positiveExpectedCategories - 1
  const pValue = chiSquareDistributionSurvivalPValue(statistic, degreesOfFreedom)
  return {
    sampleSize,
    statistic,
    degreesOfFreedom,
    pValue,
    effectSize: Math.sqrt(statistic / sampleSize),
    rows: rows.map(({ label, observed, expected, standardizedResidual }) => ({
      label,
      observed,
      expected,
      standardizedResidual,
    })),
    excludedZeroExpectedCategories,
  }
}

export function calculateChiSquareIndependence(
  observed: readonly (readonly number[])[],
): ChiSquareIndependenceCalculation {
  if (observed.length < 2 || observed.some((row) => row.length < 2)
    || observed.some((row) => row.length !== observed[0].length)) {
    throw new RangeError('A contingency table must contain at least two rows and two columns of equal width.')
  }
  if (observed.some((row) => row.some((count) => !Number.isInteger(count) || count < 0))) {
    throw new RangeError('Contingency-table frequencies must be non-negative integers.')
  }

  const rowTotals = observed.map((row) => row.reduce((total, count) => total + count, 0))
  const columnTotals = observed[0].map((_, column) => observed.reduce((total, row) => total + row[column], 0))
  const sampleSize = rowTotals.reduce((total, count) => total + count, 0)
  const activeRowIndices = rowTotals.flatMap((total, index) => total > 0 ? [index] : [])
  const activeColumnIndices = columnTotals.flatMap((total, index) => total > 0 ? [index] : [])
  if (sampleSize < 1 || activeRowIndices.length < 2 || activeColumnIndices.length < 2) {
    throw new RangeError('At least two positive row margins and two positive column margins are required.')
  }

  const expected = observed.map((row, rowIndex) => row.map((_, columnIndex) => (
    rowTotals[rowIndex] * columnTotals[columnIndex] / sampleSize
  )))
  const residuals = observed.map((row, rowIndex) => row.map((count, columnIndex) => {
    const expectedCount = expected[rowIndex][columnIndex]
    return expectedCount > 0 ? (count - expectedCount) / Math.sqrt(expectedCount) : null
  }))
  let statistic = 0
  let minimumExpectedFrequency = Number.POSITIVE_INFINITY
  let cellsBelowFive = 0
  let hasExpectedBelowOne = false
  const activeCellCount = activeRowIndices.length * activeColumnIndices.length
  for (const rowIndex of activeRowIndices) {
    for (const columnIndex of activeColumnIndices) {
      const expectedCount = expected[rowIndex][columnIndex]
      const difference = observed[rowIndex][columnIndex] - expectedCount
      statistic += difference * difference / expectedCount
      minimumExpectedFrequency = Math.min(minimumExpectedFrequency, expectedCount)
      if (expectedCount < 5) cellsBelowFive += 1
      if (expectedCount < 1) hasExpectedBelowOne = true
    }
  }
  if (!Number.isFinite(statistic) || !Number.isFinite(minimumExpectedFrequency)) {
    throw new RangeError('The chi-square calculation produced a non-finite intermediate value.')
  }

  const degreesOfFreedom = (activeRowIndices.length - 1) * (activeColumnIndices.length - 1)
  const pValue = chiSquareDistributionSurvivalPValue(statistic, degreesOfFreedom)
  const denominator = sampleSize * Math.min(activeRowIndices.length - 1, activeColumnIndices.length - 1)
  const effectSize = Math.sqrt(statistic / denominator)
  return {
    sampleSize,
    statistic,
    degreesOfFreedom,
    pValue,
    effectSize,
    effectSizeName: activeRowIndices.length === 2 && activeColumnIndices.length === 2
      ? 'Phi coefficient'
      : "Cramér's V",
    rowTotals,
    columnTotals,
    expected,
    standardizedResiduals: residuals,
    activeRowCount: activeRowIndices.length,
    activeColumnCount: activeColumnIndices.length,
    minimumExpectedFrequency,
    cellsBelowFive,
    activeCellCount,
    hasExpectedBelowOne,
  }
}

function logCombination(total: number, selected: number): number {
  if (selected < 0 || selected > total) return Number.NEGATIVE_INFINITY
  return logGamma(total + 1) - logGamma(selected + 1) - logGamma(total - selected + 1)
}

function logHypergeometricProbability(
  cell: number,
  rowTotal: number,
  columnTotal: number,
  sampleSize: number,
): number {
  return logCombination(columnTotal, cell)
    + logCombination(sampleSize - columnTotal, rowTotal - cell)
    - logCombination(sampleSize, rowTotal)
}

export function calculateFisherExact2x2(
  observed: readonly [readonly [number, number], readonly [number, number]],
): FisherExactCalculation {
  const [[a, b], [c, d]] = observed
  if ([a, b, c, d].some((count) => !Number.isInteger(count) || count < 0)) {
    throw new RangeError('Fisher’s exact test requires non-negative integer cell counts.')
  }
  const rowTotal = a + b
  const secondRowTotal = c + d
  const firstColumnTotal = a + c
  const sampleSize = rowTotal + secondRowTotal
  if (rowTotal === 0 || secondRowTotal === 0 || firstColumnTotal === 0
    || b + d === 0 || sampleSize === 0) {
    throw new RangeError('Fisher’s exact test requires positive row and column margins.')
  }

  const oddsNumerator = a * d
  const oddsDenominator = b * c
  let oddsRatio: number | null
  let oddsRatioLabel: string
  if (oddsDenominator === 0) {
    oddsRatio = null
    oddsRatioLabel = oddsNumerator === 0 ? 'Undefined (0/0)' : '+Infinity (positive numerator, zero denominator)'
  } else if (oddsNumerator === 0) {
    oddsRatio = 0
    oddsRatioLabel = '0'
  } else {
    const logOddsRatio = Math.log(a) + Math.log(d) - Math.log(b) - Math.log(c)
    if (logOddsRatio > Math.log(Number.MAX_VALUE)) {
      oddsRatio = null
      oddsRatioLabel = '+Infinity (outside finite numeric range)'
    } else if (logOddsRatio < Math.log(Number.MIN_VALUE)) {
      oddsRatio = null
      oddsRatioLabel = 'Below the smallest positive finite odds ratio'
    } else {
      oddsRatio = (a / b) * (d / c)
      oddsRatioLabel = String(oddsRatio)
    }
  }

  const minimumCell = Math.max(0, rowTotal + firstColumnTotal - sampleSize)
  const maximumCell = Math.min(rowTotal, firstColumnTotal)
  const mode = Math.min(maximumCell, Math.max(minimumCell,
    Math.floor(((rowTotal + 1) * (firstColumnTotal + 1)) / (sampleSize + 2))))
  const maximumLogProbability = logHypergeometricProbability(mode, rowTotal, firstColumnTotal, sampleSize)
  const observedLogProbability = logHypergeometricProbability(a, rowTotal, firstColumnTotal, sampleSize)
  const orderingTolerance = 1e-12
  let totalScaledProbability = 0
  let selectedScaledProbability = 0
  let totalCorrection = 0
  let selectedCorrection = 0
  const addProbability = (logProbability: number) => {
    const scaledProbability = Math.exp(logProbability - maximumLogProbability)
    const adjustedTotal = scaledProbability - totalCorrection
    const nextTotal = totalScaledProbability + adjustedTotal
    totalCorrection = (nextTotal - totalScaledProbability) - adjustedTotal
    totalScaledProbability = nextTotal
    if (logProbability <= observedLogProbability + orderingTolerance) {
      const adjustedSelected = scaledProbability - selectedCorrection
      const nextSelected = selectedScaledProbability + adjustedSelected
      selectedCorrection = (nextSelected - selectedScaledProbability) - adjustedSelected
      selectedScaledProbability = nextSelected
    }
  }

  addProbability(maximumLogProbability)
  let logProbability = maximumLogProbability
  for (let cell = mode; cell > minimumCell; cell -= 1) {
    const logRatioToPrevious = Math.log(firstColumnTotal - cell + 1)
      + Math.log(rowTotal - cell + 1)
      - Math.log(cell)
      - Math.log(sampleSize - firstColumnTotal - rowTotal + cell)
    logProbability -= logRatioToPrevious
    addProbability(logProbability)
  }
  logProbability = maximumLogProbability
  for (let cell = mode; cell < maximumCell; cell += 1) {
    const logRatioToNext = Math.log(firstColumnTotal - cell)
      + Math.log(rowTotal - cell)
      - Math.log(cell + 1)
      - Math.log(sampleSize - firstColumnTotal - rowTotal + cell + 1)
    logProbability += logRatioToNext
    addProbability(logProbability)
  }

  const pValue = Math.min(1, selectedScaledProbability / totalScaledProbability)
  const probabilityUnderflow = pValue === 0 && Number.isFinite(observedLogProbability)
  return {
    pValue,
    oddsRatio,
    oddsRatioLabel,
    probabilityUnderflow,
  }
}

function expectedDistributionForInput(input: AnalysisInput): ExpectedDistributionEntry[] {
  const distribution = input.parameters?.expectedDistribution
  if (typeof distribution !== 'string') throw new RangeError('Expected category probabilities are required.')
  const equalProportions = input.parameters?.equalProportions === true
  const parsed = parseExpectedDistribution(distribution, equalProportions)
  if (parsed.error) throw new RangeError(parsed.error)
  return parsed.entries
}

function buildMatrixTable(
  rowLabels: readonly string[],
  columnLabels: readonly string[],
  values: readonly (readonly (number | null)[])[],
  rowTotals?: readonly number[],
): AnalysisResultTable {
  return {
    columns: [
      { key: 'rowCategory', label: 'Category' },
      ...columnLabels.map((label, index) => ({ key: `category-${index}`, label })),
      ...(rowTotals ? [{ key: 'rowTotal', label: 'Total' }] : []),
    ],
    rows: rowLabels.map((label, rowIndex) => ({
      rowCategory: label,
      ...Object.fromEntries(columnLabels.map((_, columnIndex) => [
        `category-${columnIndex}`,
        values[rowIndex][columnIndex],
      ])),
      ...(rowTotals ? { rowTotal: rowTotals[rowIndex] } : {}),
    })),
  }
}

function buildColumnTotalsTable(
  columnLabels: readonly string[],
  columnTotals: readonly number[],
  grandTotal: number,
): AnalysisResultTable {
  return {
    columns: [{ key: 'category', label: 'Column category' }, { key: 'total', label: 'Column total' }],
    rows: [
      ...columnLabels.map((label, index) => ({ category: label, total: columnTotals[index] })),
      { category: 'Grand total', total: grandTotal },
    ],
  }
}

function computeGoodnessOfFit(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const variable = input.variables.category[0]
  const entries = expectedDistributionForInput(input)
  const counts = new Map(entries.map(({ label }) => [label, 0]))
  for (const rowIndex of context.completeCaseRowIndices) {
    const label = normalizeCategoryValue(input.dataset.rows[rowIndex][variable])
    if (label !== null && counts.has(label)) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const calculation = calculateChiSquareGoodnessOfFit(entries.map(({ label, probability }) => ({
    label,
    expectedProbability: probability,
    observed: counts.get(label) ?? 0,
  })))
  const warnings = calculation.excludedZeroExpectedCategories.length > 0
    ? [issue(
      'zero-expected-categories-excluded',
      `Zero-observed, zero-probability categories were retained in the table but excluded from the chi-square degrees of freedom: ${calculation.excludedZeroExpectedCategories.join(', ')}.`,
      'warning',
    )]
    : []
  const table: AnalysisResultTable = {
    columns: [
      { key: 'category', label: 'Category' },
      { key: 'observed', label: 'Observed' },
      { key: 'expected', label: 'Expected' },
      { key: 'standardizedResidual', label: 'Pearson residual' },
    ],
    rows: calculation.rows.map((row) => ({
      category: row.label,
      observed: row.observed,
      expected: row.expected,
      standardizedResidual: row.standardizedResidual,
    })),
  }
  return {
    schemaVersion: 1,
    analysisId: CATEGORICAL_ANALYSIS_IDS.goodnessOfFit,
    summary: `Observed frequencies for ${variable} were compared with the specified expected distribution.`,
    testStatistic: {
      name: 'Pearson chi-square',
      value: calculation.statistic,
      pValue: calculation.pValue,
      degreesOfFreedom: calculation.degreesOfFreedom,
    },
    effectSizes: [{
      name: "Cohen's w",
      value: calculation.effectSize,
      interpretation: 'Cohen’s w = sqrt(χ²/n), a descriptive goodness-of-fit effect size.',
    }],
    sampleSizes: [{ n: calculation.sampleSize }],
    tables: [table],
    assumptionChecks: [
      { id: 'independent-observations', label: 'Independent observations', status: 'not-tested', detail: 'Independence depends on study design and is not tested from the table.' },
      { id: 'expected-probabilities', label: 'Expected proportions', status: 'not-tested', detail: 'Expected probabilities are treated as fixed in advance; parameters estimated from data are not supported.' },
    ],
    warnings,
    metadata: {
      probabilitySumTolerance,
      expectedProportionsFixed: true,
      excludedZeroExpectedCategoryCount: calculation.excludedZeroExpectedCategories.length,
    },
  }
}

function computeIndependence(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const rowVariable = input.variables.rows[0]
  const columnVariable = input.variables.columns[0]
  const { rowLabels, columnLabels, observed } = buildContingencyTable(input, rowVariable, columnVariable, context)
  const calculation = calculateChiSquareIndependence(observed)
  const expected = buildMatrixTable(rowLabels, columnLabels, calculation.expected, calculation.rowTotals)
  const residuals = buildMatrixTable(rowLabels, columnLabels, calculation.standardizedResiduals)
  const observedTable = buildMatrixTable(rowLabels, columnLabels, observed, calculation.rowTotals)
  const columnTotals = buildColumnTotalsTable(columnLabels, calculation.columnTotals, calculation.sampleSize)
  const expectedBelowFiveFraction = calculation.cellsBelowFive / calculation.activeCellCount
  const warnings: AnalysisIssue[] = []
  if (calculation.cellsBelowFive > 0
    && (expectedBelowFiveFraction > approximationWarningFraction || calculation.hasExpectedBelowOne)) {
    warnings.push(issue(
      'sparse-expected-frequencies',
      `${calculation.cellsBelowFive} of ${calculation.activeCellCount} active expected cells are below 5; `
        + `${calculation.hasExpectedBelowOne ? 'at least one is below 1. ' : ''}`
        + 'The chi-square approximation may be questionable; these common diagnostics are not universal guarantees. No cells were merged.',
      'warning',
    ))
  }
  const emptyRowCount = rowLabels.length - calculation.activeRowCount
  const emptyColumnCount = columnLabels.length - calculation.activeColumnCount
  if (emptyRowCount + emptyColumnCount > 0) {
    warnings.push(issue(
      'zero-margin-categories',
      `${emptyRowCount} row and ${emptyColumnCount} column category/categories have zero complete-case margins. They remain visible in the tables but are excluded from degrees of freedom.`,
      'warning',
    ))
  }
  return {
    schemaVersion: 1,
    analysisId: CATEGORICAL_ANALYSIS_IDS.independence,
    summary: `The association between ${rowVariable} and ${columnVariable} was tested using complete cases.`,
    testStatistic: {
      name: 'Pearson chi-square',
      value: calculation.statistic,
      pValue: calculation.pValue,
      degreesOfFreedom: calculation.degreesOfFreedom,
    },
    estimates: [
      { id: 'minimum-expected-frequency', label: 'Minimum expected frequency', value: calculation.minimumExpectedFrequency },
      { id: 'cells-below-five', label: 'Expected cells below 5', value: calculation.cellsBelowFive },
      { id: 'cells-below-five-percent', label: 'Percent of active cells below 5', value: expectedBelowFiveFraction * 100 },
      { id: 'expected-below-one', label: 'Any expected cell below 1 (1 = yes)', value: calculation.hasExpectedBelowOne ? 1 : 0 },
    ],
    effectSizes: [{
      name: calculation.effectSizeName,
      value: calculation.effectSize,
      interpretation: calculation.effectSizeName === 'Phi coefficient'
        ? 'Phi = sqrt(χ²/n), defined here for a 2×2 table.'
        : "Cramér's V = sqrt(χ² / (n × min(r−1,c−1))) using nonzero margins.",
    }],
    sampleSizes: [{ n: calculation.sampleSize }],
    tables: [observedTable, expected, residuals, columnTotals],
    assumptionChecks: [
      { id: 'independent-observations', label: 'Independent observations', status: 'not-tested', detail: 'Independence depends on study design and is not tested from the contingency table.' },
      { id: 'expected-frequency-approximation', label: 'Expected-frequency approximation', status: warnings.some(({ code }) => code === 'sparse-expected-frequencies') ? 'warning' : 'not-tested', detail: 'Review the reported expected-frequency diagnostics; the rules are heuristics, not mathematical guarantees.' },
    ],
    warnings,
    metadata: {
      minimumExpectedFrequency: calculation.minimumExpectedFrequency,
      cellsBelowFive: calculation.cellsBelowFive,
      activeCellCount: calculation.activeCellCount,
      cellsBelowFivePercent: expectedBelowFiveFraction * 100,
      hasExpectedBelowOne: calculation.hasExpectedBelowOne,
      rowTotalCount: calculation.rowTotals.length,
      columnTotalCount: calculation.columnTotals.length,
    },
  }
}

function computeFisherExact(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const rowVariable = input.variables.rows[0]
  const columnVariable = input.variables.columns[0]
  const { rowLabels, columnLabels, observed } = buildContingencyTable(input, rowVariable, columnVariable, context)
  const counts: [[number, number], [number, number]] = [
    [observed[0][0], observed[0][1]],
    [observed[1][0], observed[1][1]],
  ]
  const calculation = calculateFisherExact2x2(counts)
  const rowTotals = observed.map((row) => row.reduce((total, count) => total + count, 0))
  const columnTotals = columnLabels.map((_, column) => observed.reduce((total, row) => total + row[column], 0))
  const observedTable = buildMatrixTable(rowLabels, columnLabels, observed, rowTotals)
  const inferenceTable: AnalysisResultTable = {
    columns: [{ key: 'measure', label: 'Measure' }, { key: 'value', label: 'Value' }],
    rows: [
      { measure: 'Odds ratio (a × d)/(b × c), using displayed row and column order', value: calculation.oddsRatioLabel },
      { measure: 'Two-sided exact p-value', value: calculation.pValue },
      { measure: 'Two-sided convention', value: 'Probability ordering: sum probabilities no greater than the observed table probability, conditional on margins.' },
    ],
  }
  const marginsTable = buildColumnTotalsTable(columnLabels, columnTotals, context.completeCaseRowIndices.length)
  const warnings = calculation.probabilityUnderflow
    ? [issue(
      'fisher-p-value-underflow',
      'The exact p-value is below the smallest positive JavaScript number and is represented as 0.',
      'warning',
    )]
    : []
  return {
    schemaVersion: 1,
    analysisId: CATEGORICAL_ANALYSIS_IDS.fisherExact,
    summary: `Fisher’s exact test evaluates the association between ${rowVariable} and ${columnVariable}, conditional on the observed margins.`,
    testStatistic: {
      name: 'Two-sided exact p-value',
      value: calculation.pValue,
      pValue: calculation.pValue,
    },
    ...(calculation.oddsRatio !== null && Number.isFinite(calculation.oddsRatio)
      ? { estimates: [{ id: 'odds-ratio', label: 'Odds ratio', value: calculation.oddsRatio }] }
      : {}),
    sampleSizes: [{ n: context.completeCaseRowIndices.length }],
    tables: [observedTable, inferenceTable, marginsTable],
    assumptionChecks: [
      { id: 'fixed-margins', label: 'Conditional inference', status: 'not-tested', detail: 'The exact distribution conditions on the observed row and column margins.' },
      { id: 'independent-observations', label: 'Independent observations', status: 'not-tested', detail: 'Independence depends on study design and is not tested from the table.' },
    ],
    warnings,
    metadata: {
      oddsRatioHandling: calculation.oddsRatioLabel,
      twoSidedPValueConvention: 'Probability ordering conditional on margins',
      probabilityUnderflow: calculation.probabilityUnderflow,
    },
  }
}

function createCategoricalDefinition(
  id: typeof CATEGORICAL_ANALYSIS_IDS[keyof typeof CATEGORICAL_ANALYSIS_IDS],
  name: string,
  description: string,
  variableRequirements: AnalysisDefinition['variableRequirements'],
  compute: AnalysisDefinition['compute'],
  resultSections: AnalysisDefinition['resultSchema']['sections'],
  visualizations: AnalysisDefinition['visualizations'],
  extraValidation?: AnalysisDefinition['validateInput'],
  parameters?: AnalysisDefinition['parameters'],
): AnalysisDefinition {
  const base = {
    id,
    name,
    description,
    category: 'categorical' as const,
    requiredVariableCount: variableRequirements.reduce((total, requirement) => total + requirement.minCount, 0),
    minimumSampleSize: 1,
    variableRequirements,
    ...(parameters ? { parameters } : {}),
    validateInput: (input: AnalysisInput, definition: AnalysisDefinition, baseValidation?: AnalysisValidationResult) => {
      const categoricalValidation = validateCategoricalInput(input, definition, baseValidation)
      const methodValidation = extraValidation?.(input, definition, baseValidation)
      return createAnalysisValidationResult(
        [...categoricalValidation.errors, ...(methodValidation?.errors ?? [])],
      )
    },
    compute,
    resultSchema: { sections: resultSections },
    visualizations,
  }
  return analysisRegistry.get(id) ?? analysisRegistry.register(base)
}

const categoryRequirement = [{ key: 'category', label: 'Categorical variable', acceptedTypes: ['category', 'text'] as const, minCount: 1, maxCount: 1 }]
const contingencyRequirements = [
  { key: 'rows', label: 'Row variable', acceptedTypes: ['category', 'text'] as const, minCount: 1, maxCount: 1 },
  { key: 'columns', label: 'Column variable', acceptedTypes: ['category', 'text'] as const, minCount: 1, maxCount: 1 },
]

export const chiSquareGoodnessOfFitAnalysis = createCategoricalDefinition(
  CATEGORICAL_ANALYSIS_IDS.goodnessOfFit,
  'Chi-square goodness-of-fit',
  'Compare observed frequencies in one categorical variable with fixed expected proportions or explicitly selected equal proportions.',
  categoryRequirement,
  computeGoodnessOfFit,
  ['summary', 'testStatistic', 'effectSizes', 'sampleSizes', 'tables', 'assumptionChecks', 'warnings', 'metadata'],
  ['table', 'bar'],
  (input, _definition, baseValidation) => validateGoodnessOfFitInput(input, baseValidation),
  [
    { key: 'expectedDistribution', label: 'Expected categories and probabilities', type: 'string', required: true },
    { key: 'equalProportions', label: 'Equal proportions', type: 'boolean', defaultValue: false },
  ],
)

export const chiSquareIndependenceAnalysis = createCategoricalDefinition(
  CATEGORICAL_ANALYSIS_IDS.independence,
  'Chi-square test of independence',
  'Test whether two categorical variables are associated using a Pearson chi-square contingency-table test.',
  contingencyRequirements,
  computeIndependence,
  ['summary', 'estimates', 'testStatistic', 'effectSizes', 'sampleSizes', 'tables', 'assumptionChecks', 'warnings', 'metadata'],
  ['table', 'heatmap'],
  (input, _definition, baseValidation) => validateContingency(input, baseValidation, 'chi-square'),
)

export const fisherExactAnalysis = createCategoricalDefinition(
  CATEGORICAL_ANALYSIS_IDS.fisherExact,
  'Fisher’s exact test (2×2)',
  'Calculate a two-sided exact association test for a 2×2 contingency table, conditional on its margins.',
  contingencyRequirements,
  computeFisherExact,
  ['summary', 'estimates', 'testStatistic', 'sampleSizes', 'tables', 'assumptionChecks', 'warnings', 'metadata'],
  ['table', 'heatmap'],
  (input, _definition, baseValidation) => validateContingency(input, baseValidation, 'fisher'),
)
