import { analysisRegistry } from './registry'
import { createAnalysisValidationResult } from './validation'
import type {
  AnalysisComputationContext,
  AnalysisDescriptiveSummary,
  AnalysisInput,
  AnalysisIssue,
  AnalysisResult,
  AnalysisResultTable,
} from './types'

export const DESCRIPTIVE_STATISTICS_ID = 'descriptive.statistics'
export const DEFAULT_DESCRIPTIVE_PERCENTILES = [5, 10, 25, 50, 75, 90, 95] as const

export interface DescriptiveStatisticsCalculation {
  summary: AnalysisDescriptiveSummary
  warnings: readonly AnalysisIssue[]
}

export function parseDescriptivePercentiles(value: string): number[] | null {
  const entries = value.split(',').map((entry) => entry.trim())
  if (entries.length === 0 || entries.some((entry) => entry.length === 0)) return null

  const percentiles = entries.map(Number)
  if (percentiles.some((percentile) => !Number.isFinite(percentile) || percentile < 0 || percentile > 100)) {
    return null
  }
  if (new Set(percentiles).size !== percentiles.length) return null
  return percentiles.sort((left, right) => left - right)
}

function quantile(sortedValues: readonly number[], probability: number): number {
  const position = (sortedValues.length - 1) * probability
  const lowerIndex = Math.floor(position)
  const upperIndex = Math.ceil(position)
  const lowerValue = sortedValues[lowerIndex]
  const upperValue = sortedValues[upperIndex]
  const fraction = position - lowerIndex
  return lowerValue * (1 - fraction) + upperValue * fraction
}

function createWarning(code: string, message: string): AnalysisIssue {
  return { code, message, severity: 'warning' }
}

function ensureFinite(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} cannot be represented as a finite number for this dataset.`)
  }
  return value
}

export function calculateDescriptiveStatistics(
  inputValues: readonly number[],
  variable: string,
  percentiles: readonly number[] = DEFAULT_DESCRIPTIVE_PERCENTILES,
  missingCount = 0,
): DescriptiveStatisticsCalculation {
  if (inputValues.length === 0) {
    throw new RangeError('Descriptive statistics requires at least one valid observation.')
  }
  if (!Number.isInteger(missingCount) || missingCount < 0) {
    throw new RangeError('Missing observation count must be a non-negative integer.')
  }

  let scale = 0
  for (const value of inputValues) {
    if (!Number.isFinite(value)) {
      throw new RangeError('Descriptive statistics accepts only finite numeric observations.')
    }
    scale = Math.max(scale, Math.abs(value))
  }

  const sortedValues = [...inputValues].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  const n = sortedValues.length
  const minimum = sortedValues[0]
  const maximum = sortedValues[n - 1]

  let scaledMean = 0
  let secondMoment = 0
  let thirdMoment = 0
  let fourthMoment = 0
  let scaledSum = 0
  let sumCorrection = 0
  if (scale > 0) {
    for (let index = 0; index < n; index += 1) {
      const value = inputValues[index] / scale
      const correctedValue = value - sumCorrection
      const nextSum = scaledSum + correctedValue
      sumCorrection = (nextSum - scaledSum) - correctedValue
      scaledSum = nextSum
      const previousCount = index
      const count = index + 1
      const delta = value - scaledMean
      const deltaByCount = delta / count
      const deltaByCountSquared = deltaByCount * deltaByCount
      const term = delta * deltaByCount * previousCount

      fourthMoment += term * deltaByCountSquared * (count * count - 3 * count + 3)
        + 6 * deltaByCountSquared * secondMoment
        - 4 * deltaByCount * thirdMoment
      thirdMoment += term * deltaByCount * (count - 2) - 3 * deltaByCount * secondMoment
      secondMoment += term
      scaledMean += deltaByCount
    }
  }

  const mean = ensureFinite('Mean', (scaledSum / n) * scale)
  const q1 = quantile(sortedValues, 0.25)
  const median = quantile(sortedValues, 0.5)
  const q3 = quantile(sortedValues, 0.75)
  const range = ensureFinite('Range', maximum - minimum)
  const interquartileRange = ensureFinite('Interquartile range', q3 - q1)
  const warnings: AnalysisIssue[] = []

  let mode: number | readonly number[] | null = null
  let maximumFrequency = 1
  let runStart = 0
  const modes: number[] = []
  for (let index = 1; index <= n; index += 1) {
    if (index < n && sortedValues[index] === sortedValues[runStart]) continue
    const frequency = index - runStart
    if (frequency > maximumFrequency) {
      maximumFrequency = frequency
      modes.length = 0
      modes.push(sortedValues[runStart])
    } else if (frequency === maximumFrequency && frequency > 1) {
      modes.push(sortedValues[runStart])
    }
    runStart = index
  }
  if (maximumFrequency > 1) mode = modes.length === 1 ? modes[0] : modes
  else warnings.push(createWarning('mode-undefined', 'No mode is defined because every observed value occurs only once.'))

  const quantileProbabilities = [...new Set([
    0.25,
    0.5,
    0.75,
    ...percentiles.map((percentile) => percentile / 100),
  ])].sort((left, right) => left - right)
  const quantiles = quantileProbabilities.map((probability) => ({
    probability,
    value: ensureFinite('Quantile', quantile(sortedValues, probability)),
  }))

  let variance: number | undefined
  let standardDeviation: number | undefined
  if (n >= 2) {
    const scaledVariance = secondMoment / (n - 1)
    variance = ensureFinite('Sample variance', scaledVariance * scale * scale)
    standardDeviation = ensureFinite('Sample standard deviation', Math.sqrt(scaledVariance) * scale)
  } else {
    warnings.push(createWarning(
      'sample-dispersion-undefined',
      'Sample variance and standard deviation are not defined for fewer than two valid observations.',
    ))
  }

  let skewness: number | undefined
  let kurtosis: number | undefined
  if (n < 3) {
    warnings.push(createWarning(
      'skewness-undefined',
      'Adjusted Fisher–Pearson skewness requires at least three valid observations.',
    ))
  }
  if (n < 4) {
    warnings.push(createWarning(
      'kurtosis-undefined',
      'Unbiased Fisher excess kurtosis requires at least four valid observations.',
    ))
  }
  if (secondMoment === 0) {
    warnings.push(createWarning(
      'shape-statistics-undefined',
      'Skewness and kurtosis are not defined for a constant variable.',
    ))
  } else {
    if (n >= 3) {
      skewness = ensureFinite(
        'Skewness',
        (Math.sqrt(n * (n - 1)) / (n - 2))
          * (Math.sqrt(n) * thirdMoment / (secondMoment ** 1.5)),
      )
    }

    if (n >= 4) {
      const momentExcessKurtosis = (n * fourthMoment / (secondMoment * secondMoment)) - 3
      kurtosis = ensureFinite(
        'Kurtosis',
        ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * momentExcessKurtosis + 6),
      )
    }
  }

  const summary: AnalysisDescriptiveSummary = {
    variable,
    n,
    missingCount,
    excludedCount: missingCount,
    mean,
    median,
    mode,
    variance,
    varianceKind: 'sample',
    standardDeviation,
    minimum,
    maximum,
    range,
    interquartileRange,
    skewness,
    kurtosis,
    quantiles,
  }

  return { summary, warnings }
}

function createResultsTable(
  summary: AnalysisDescriptiveSummary,
  percentiles: readonly number[],
): AnalysisResultTable {
  const rows: AnalysisResultTable['rows'][number][] = []
  const add = (section: string, statistic: string, value: number | string | boolean | null | undefined) => {
    rows.push({ section, statistic, value: value ?? null })
  }
  const quantileValue = (probability: number) => summary.quantiles?.find(
    (item) => item.probability === probability,
  )?.value

  add('Central tendency', 'Mean', summary.mean)
  add('Central tendency', 'Median', summary.median)
  const modeValue = summary.mode === undefined
    ? null
    : typeof summary.mode === 'number' || typeof summary.mode === 'string' || typeof summary.mode === 'boolean' || summary.mode === null
      ? summary.mode
      : Array.from(summary.mode).join(', ')
  add('Central tendency', 'Mode', modeValue)

  add('Dispersion', 'Minimum', summary.minimum)
  add('Dispersion', 'Maximum', summary.maximum)
  add('Dispersion', 'Range', summary.range)
  add('Dispersion', 'Sample variance', summary.variance)
  add('Dispersion', 'Sample standard deviation', summary.standardDeviation)
  add('Dispersion', 'Interquartile range (IQR)', summary.interquartileRange)

  add('Position', 'Q1', quantileValue(0.25))
  add('Position', 'Q2', quantileValue(0.5))
  add('Position', 'Q3', quantileValue(0.75))
  for (const percentile of percentiles) {
    const probability = percentile / 100
    add(
      'Position',
      `Percentile ${percentile}%`,
      quantileValue(probability),
    )
  }

  add('Distribution shape', 'Adjusted Fisher–Pearson skewness', summary.skewness)
  add('Distribution shape', 'Unbiased Fisher excess kurtosis', summary.kurtosis)

  add('Observation counts', 'Valid observations', summary.n)
  add('Observation counts', 'Missing observations', summary.missingCount)
  add('Observation counts', 'Excluded observations', summary.excludedCount)

  return {
    columns: [
      { key: 'section', label: 'Category' },
      { key: 'statistic', label: 'Statistic' },
      { key: 'value', label: 'Value' },
    ],
    rows,
  }
}

const validatePercentiles = (input: AnalysisInput) => {
  const parameter = input.parameters?.percentiles
  if (typeof parameter !== 'string' || parseDescriptivePercentiles(parameter) === null) {
    return createAnalysisValidationResult([{
      code: 'invalid-percentiles',
      message: 'Percentiles must be unique comma-separated numbers from 0 to 100.',
      severity: 'error',
      field: 'parameters.percentiles',
    }])
  }
  return createAnalysisValidationResult()
}

function computeDescriptiveStatistics(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const variable = input.variables.value[0]
  if (!variable) throw new Error('Descriptive statistics requires one numerical variable.')

  const percentilesParameter = input.parameters?.percentiles
  if (typeof percentilesParameter !== 'string') {
    throw new Error('Descriptive statistics requires a valid percentile parameter.')
  }
  const percentiles = parseDescriptivePercentiles(percentilesParameter)
  if (!percentiles) throw new Error('Descriptive statistics received invalid percentiles.')

  const values = context.completeCaseRowIndices.map((rowIndex) => {
    const value = input.dataset.rows[rowIndex][variable]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new RangeError(`Variable "${variable}" contains an invalid numeric value.`)
    }
    return value
  })
  const calculation = calculateDescriptiveStatistics(
    values,
    variable,
    percentiles,
    context.missingObservationCount,
  )

  return {
    schemaVersion: 1,
    analysisId: DESCRIPTIVE_STATISTICS_ID,
    summary: `Descriptive statistics for ${variable} from ${calculation.summary.n} valid observation(s).`,
    descriptiveSummaries: [calculation.summary],
    tables: [createResultsTable(calculation.summary, percentiles)],
    warnings: calculation.warnings,
    metadata: {
      variance: 'sample (n - 1)',
      quantileMethod: 'Hyndman–Fan Type 7',
      skewness: 'Adjusted Fisher–Pearson sample skewness',
      kurtosis: 'Unbiased Fisher excess kurtosis',
      percentiles: percentiles.join(', '),
    },
  }
}

export const descriptiveStatisticsAnalysis = analysisRegistry.get(DESCRIPTIVE_STATISTICS_ID) ?? analysisRegistry.register({
  id: DESCRIPTIVE_STATISTICS_ID,
  name: 'Descriptive Statistics',
  description: 'Summarize the center, spread, position, shape, and observation counts of one numerical variable.',
  category: 'descriptive',
  requiredVariableCount: 1,
  minimumSampleSize: 1,
  variableRequirements: [
    { key: 'value', label: 'Numerical variable', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
  ],
  parameters: [
    {
      key: 'percentiles',
      label: 'Percentiles',
      type: 'string',
      required: true,
      defaultValue: DEFAULT_DESCRIPTIVE_PERCENTILES.join(', '),
    },
  ],
  validateInput: validatePercentiles,
  compute: computeDescriptiveStatistics,
  resultSchema: { sections: ['summary', 'descriptiveSummaries', 'tables', 'metadata', 'warnings'] },
  visualizations: ['table', 'histogram', 'box-plot'],
})
