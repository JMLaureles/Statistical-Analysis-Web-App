import { analysisRegistry } from './registry'
import { createAnalysisValidationResult } from './validation'
import { twoSidedStudentTPValue } from './distributions'
import { averageRanks } from './ranks'
import type {
  AnalysisComputationContext,
  AnalysisDefinition,
  AnalysisInput,
  AnalysisIssue,
  AnalysisResult,
  AnalysisTestStatistic,
  AnalysisValidationResult,
} from './types'

export const CORRELATION_ANALYSIS_ID = 'correlation.coefficient'
export const CORRELATION_METHODS = ['pearson', 'spearman'] as const
export type CorrelationMethod = typeof CORRELATION_METHODS[number]

const fisherZCriticalValue = 1.959963984540054
interface PairedValues {
  x: number
  y: number
}

export interface CorrelationCalculation {
  method: CorrelationMethod
  coefficient: number
  sampleSize: number
  testStatistic: number | null
  testStatisticLimit?: AnalysisTestStatistic['limit']
  pValue: number
  degreesOfFreedom: number
  confidenceInterval?: { lower: number; upper: number; level: number }
  hasTiedRanks: boolean
  warnings: readonly AnalysisIssue[]
}

export interface CorrelationTrendline {
  x: readonly [number, number]
  y: readonly [number, number]
}

function createWarning(code: string, message: string): AnalysisIssue {
  return { code, message, severity: 'warning' }
}

function pearsonCoefficient(pairs: readonly PairedValues[]): number {
  let xScale = 0
  let yScale = 0
  for (const pair of pairs) {
    xScale = Math.max(xScale, Math.abs(pair.x))
    yScale = Math.max(yScale, Math.abs(pair.y))
  }
  if (xScale === 0 || yScale === 0) {
    throw new RangeError('Correlation is undefined when either selected variable is constant.')
  }

  let xSum = 0
  let ySum = 0
  let xCorrection = 0
  let yCorrection = 0
  for (const pair of pairs) {
    const scaledX = pair.x / xScale
    const adjustedX = scaledX - xCorrection
    const nextXSum = xSum + adjustedX
    xCorrection = (nextXSum - xSum) - adjustedX
    xSum = nextXSum

    const scaledY = pair.y / yScale
    const adjustedY = scaledY - yCorrection
    const nextYSum = ySum + adjustedY
    yCorrection = (nextYSum - ySum) - adjustedY
    ySum = nextYSum
  }
  const xMean = xSum / pairs.length
  const yMean = ySum / pairs.length

  let covariance = 0
  let xVariance = 0
  let yVariance = 0
  let covarianceCorrection = 0
  let xVarianceCorrection = 0
  let yVarianceCorrection = 0
  for (const pair of pairs) {
    const xDifference = pair.x / xScale - xMean
    const yDifference = pair.y / yScale - yMean
    const covarianceTerm = xDifference * yDifference
    const adjustedCovarianceTerm = covarianceTerm - covarianceCorrection
    const nextCovariance = covariance + adjustedCovarianceTerm
    covarianceCorrection = (nextCovariance - covariance) - adjustedCovarianceTerm
    covariance = nextCovariance

    const xVarianceTerm = xDifference * xDifference
    const adjustedXVarianceTerm = xVarianceTerm - xVarianceCorrection
    const nextXVariance = xVariance + adjustedXVarianceTerm
    xVarianceCorrection = (nextXVariance - xVariance) - adjustedXVarianceTerm
    xVariance = nextXVariance

    const yVarianceTerm = yDifference * yDifference
    const adjustedYVarianceTerm = yVarianceTerm - yVarianceCorrection
    const nextYVariance = yVariance + adjustedYVarianceTerm
    yVarianceCorrection = (nextYVariance - yVariance) - adjustedYVarianceTerm
    yVariance = nextYVariance
  }

  if (xVariance === 0 || yVariance === 0) {
    throw new RangeError('Correlation is undefined when either selected variable is constant.')
  }
  let coefficient = covariance / Math.sqrt(xVariance * yVariance)
  if (!Number.isFinite(coefficient)) throw new RangeError('Correlation could not be represented as a finite number.')
  coefficient = Math.max(-1, Math.min(1, coefficient))
  if (1 - Math.abs(coefficient) <= 8 * Number.EPSILON) {
    coefficient = coefficient < 0 ? -1 : 1
  }
  return coefficient
}

function calculateCorrelation(
  pairs: readonly PairedValues[],
  method: CorrelationMethod,
): CorrelationCalculation {
  if (pairs.length < 3) {
    throw new RangeError('Correlation requires at least three complete paired observations.')
  }
  if (pairs.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    throw new RangeError('Correlation accepts only finite numeric observations.')
  }

  let coefficient: number
  let hasTiedRanks = false
  if (method === 'pearson') {
    coefficient = pearsonCoefficient(pairs)
  } else {
    const xRanks = averageRanks(pairs.map(({ x }) => x))
    const yRanks = averageRanks(pairs.map(({ y }) => y))
    hasTiedRanks = xRanks.hasTies || yRanks.hasTies
    coefficient = pearsonCoefficient(pairs.map((_, index) => ({
      x: xRanks.ranks[index],
      y: yRanks.ranks[index],
    })))
  }

  const degreesOfFreedom = pairs.length - 2
  let testStatistic: number | null
  let testStatisticLimit: AnalysisTestStatistic['limit']
  let pValue: number
  if (Math.abs(coefficient) === 1) {
    testStatistic = null
    testStatisticLimit = coefficient > 0 ? 'positive-infinity' : 'negative-infinity'
    pValue = 0
  } else {
    testStatistic = coefficient * Math.sqrt(degreesOfFreedom / (1 - coefficient * coefficient))
    pValue = twoSidedStudentTPValue(testStatistic, degreesOfFreedom)
    if (!Number.isFinite(testStatistic) || !Number.isFinite(pValue)) {
      throw new RangeError('Correlation inference could not be represented as finite results.')
    }
  }

  let confidenceInterval: CorrelationCalculation['confidenceInterval']
  const warnings: AnalysisIssue[] = []
  if (method === 'pearson') {
    if (pairs.length < 4) {
      warnings.push(createWarning(
        'pearson-confidence-interval-insufficient-sample',
        'The 95% Pearson confidence interval requires at least four complete pairs.',
      ))
    } else if (Math.abs(coefficient) === 1) {
      warnings.push(createWarning(
        'pearson-confidence-interval-perfect-correlation',
        'The Fisher z confidence interval is undefined for a perfect sample correlation.',
      ))
    } else {
      const fisherZ = Math.atanh(coefficient)
      const standardError = 1 / Math.sqrt(pairs.length - 3)
      confidenceInterval = {
        lower: Math.tanh(fisherZ - fisherZCriticalValue * standardError),
        upper: Math.tanh(fisherZ + fisherZCriticalValue * standardError),
        level: 0.95,
      }
    }
  } else {
    if (pairs.length <= 500) {
      warnings.push(createWarning(
        'spearman-small-sample-approximation',
        'The Spearman p-value uses a Student-t approximation that can be inaccurate below 500 pairs; an exact permutation test is not used.',
      ))
    }
    if (hasTiedRanks) {
      warnings.push(createWarning(
        'spearman-tied-ranks-approximation',
        'The Spearman p-value is approximate when ranks are tied; no exact tie-adjusted permutation test is used.',
      ))
    }
  }

  return {
    method,
    coefficient,
    sampleSize: pairs.length,
    testStatistic,
    testStatisticLimit,
    pValue,
    degreesOfFreedom,
    confidenceInterval,
    hasTiedRanks,
    warnings,
  }
}

export function calculateCorrelationStatistics(
  xValues: readonly number[],
  yValues: readonly number[],
  method: CorrelationMethod,
): CorrelationCalculation {
  if (xValues.length !== yValues.length) {
    throw new RangeError('Correlation variables must have the same number of observations.')
  }
  if (!CORRELATION_METHODS.includes(method)) {
    throw new RangeError(`Unsupported correlation method "${method}".`)
  }
  return calculateCorrelation(
    xValues.map((x, index) => ({ x, y: yValues[index] })),
    method,
  )
}

export function calculateCorrelationTrendline(
  xValues: readonly number[],
  yValues: readonly number[],
): CorrelationTrendline | null {
  if (xValues.length !== yValues.length || xValues.length < 2) return null

  let xScale = 0
  let yScale = 0
  let minimumX = Number.POSITIVE_INFINITY
  let maximumX = Number.NEGATIVE_INFINITY
  for (let index = 0; index < xValues.length; index += 1) {
    const x = xValues[index]
    const y = yValues[index]
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    xScale = Math.max(xScale, Math.abs(x))
    yScale = Math.max(yScale, Math.abs(y))
    minimumX = Math.min(minimumX, x)
    maximumX = Math.max(maximumX, x)
  }
  if (xScale === 0 || yScale === 0 || minimumX === maximumX) return null

  let xMean = 0
  let yMean = 0
  for (let index = 0; index < xValues.length; index += 1) {
    xMean += (xValues[index] / xScale) / xValues.length
    yMean += (yValues[index] / yScale) / yValues.length
  }

  let covariance = 0
  let xVariance = 0
  for (let index = 0; index < xValues.length; index += 1) {
    const xDifference = xValues[index] / xScale - xMean
    const yDifference = yValues[index] / yScale - yMean
    covariance += xDifference * yDifference
    xVariance += xDifference * xDifference
  }
  if (xVariance === 0) return null

  const scaledSlope = covariance / xVariance
  const predict = (x: number) => yScale * (yMean + scaledSlope * (x / xScale - xMean))
  const yStart = predict(minimumX)
  const yEnd = predict(maximumX)
  if (!Number.isFinite(yStart) || !Number.isFinite(yEnd)) return null
  return { x: [minimumX, maximumX], y: [yStart, yEnd] }
}

function validateCorrelationInput(
  input: AnalysisInput,
  _definition: AnalysisDefinition,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  const xVariable = input.variables.x?.[0]
  const yVariable = input.variables.y?.[0]
  if (xVariable && yVariable && xVariable === yVariable) {
    return createAnalysisValidationResult([{
      code: 'duplicate-correlation-variable',
      message: 'Select two different numerical variables for correlation.',
      severity: 'error',
      field: 'variables.y',
      variable: yVariable,
    }])
  }
  if (!baseValidation?.valid || !baseValidation.completeCaseRowIndices?.length) {
    return createAnalysisValidationResult()
  }

  const errors: AnalysisIssue[] = []
  for (const variableName of [xVariable, yVariable]) {
    if (!variableName) continue
    const firstValue = input.dataset.rows[baseValidation.completeCaseRowIndices[0]][variableName]
    const isConstant = baseValidation.completeCaseRowIndices.every(
      (rowIndex) => input.dataset.rows[rowIndex][variableName] === firstValue,
    )
    if (isConstant) {
      errors.push({
        code: 'constant-correlation-variable',
        message: `Correlation is undefined because "${variableName}" is constant across the complete observations.`,
        severity: 'error',
        field: 'variables',
        variable: variableName,
      })
    }
  }
  return createAnalysisValidationResult(errors)
}

function computeCorrelation(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const xVariable = input.variables.x?.[0]
  const yVariable = input.variables.y?.[0]
  const method = input.parameters?.method
  if (!xVariable || !yVariable) throw new Error('Correlation requires two numerical variables.')
  if (method !== 'pearson' && method !== 'spearman') throw new Error('Correlation requires a valid method.')

  const pairs = context.completeCaseRowIndices.map((rowIndex) => {
    const row = input.dataset.rows[rowIndex]
    const x = row[xVariable]
    const y = row[yVariable]
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new RangeError('Correlation received a non-finite or non-numeric complete observation.')
    }
    return { x, y }
  })
  const calculation = calculateCorrelation(pairs, method)
  const methodLabel = method === 'pearson' ? 'Pearson r' : 'Spearman rho'
  const statisticName = method === 'pearson' ? 't statistic' : 't approximation'
  const statistic: AnalysisTestStatistic = {
    name: statisticName,
    value: calculation.testStatistic,
    ...(calculation.testStatisticLimit ? { limit: calculation.testStatisticLimit } : {}),
    pValue: calculation.pValue,
    pValueKind: 'raw',
    degreesOfFreedom: calculation.degreesOfFreedom,
  }
  const confidenceInterval = calculation.confidenceInterval
    ? [{
      estimateId: 'correlation-coefficient',
      ...calculation.confidenceInterval,
    }]
    : undefined
  const tieMethod = method === 'spearman' ? 'average ranks for ties' : undefined
  const pValueMethod = method === 'pearson'
    ? 'Exact Student-t test under the bivariate-normal null hypothesis'
    : 'Two-sided Student-t approximation with n - 2 degrees of freedom'

  return {
    schemaVersion: 1,
    analysisId: CORRELATION_ANALYSIS_ID,
    summary: `${methodLabel} between ${xVariable} and ${yVariable} using ${calculation.sampleSize} complete pair(s).`,
    estimates: [{
      id: 'correlation-coefficient',
      label: methodLabel,
      value: calculation.coefficient,
    }],
    testStatistic: statistic,
    confidenceIntervals: confidenceInterval,
    sampleSizes: [{ n: calculation.sampleSize }],
    assumptionChecks: method === 'pearson'
      ? [
        { id: 'independent-pairs', label: 'Independent paired observations', status: 'not-tested' },
        { id: 'linearity', label: 'Linear relationship', status: 'not-tested' },
        { id: 'bivariate-normality', label: 'Bivariate normality for inference', status: 'not-tested' },
      ]
      : [
        { id: 'independent-pairs', label: 'Independent paired observations', status: 'not-tested' },
        { id: 'monotonicity', label: 'Monotonic relationship', status: 'not-tested' },
      ],
    warnings: calculation.warnings,
    metadata: {
      method,
      pValueMethod,
      confidenceIntervalMethod: method === 'pearson' ? 'Fisher z transformation, 95%' : null,
      rankMethod: tieMethod ?? null,
      missingObservations: context.missingObservationCount,
    },
  }
}

export const correlationAnalysis = analysisRegistry.get(CORRELATION_ANALYSIS_ID) ?? analysisRegistry.register({
  id: CORRELATION_ANALYSIS_ID,
  name: 'Correlation Analysis',
  description: 'Measure the strength and direction of association between two numerical variables.',
  category: 'correlation',
  requiredVariableCount: 2,
  minimumSampleSize: 3,
  variableRequirements: [
    { key: 'x', label: 'First numerical variable', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
    { key: 'y', label: 'Second numerical variable', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
  ],
  parameters: [{
    key: 'method',
    label: 'Correlation method',
    type: 'select',
    required: true,
    defaultValue: 'pearson',
    options: CORRELATION_METHODS,
  }],
  validateInput: validateCorrelationInput,
  compute: computeCorrelation,
  resultSchema: {
    sections: ['summary', 'estimates', 'testStatistic', 'confidenceIntervals', 'sampleSizes', 'assumptionChecks', 'warnings', 'metadata'],
  },
  visualizations: ['table', 'scatter'],
})
