import { analysisRegistry } from './registry'
import { fDistributionSurvivalPValue, studentTCriticalValue, twoSidedStudentTPValue } from './distributions'
import { createAnalysisValidationResult } from './validation'
import type {
  AnalysisComputationContext,
  AnalysisConfidenceInterval,
  AnalysisDefinition,
  AnalysisDiagnosticData,
  AnalysisInput,
  AnalysisIssue,
  AnalysisResult,
  AnalysisValidationResult,
} from './types'

export const LINEAR_REGRESSION_ID = 'regression.linear'
const confidenceLevel = 0.95
const vifWarningThreshold = 5
const qqPlotMaximumPoints = 2000

export interface RegressionPredictor {
  name: string
  values: readonly number[]
}

export interface LinearRegressionCalculation {
  sampleSize: number
  predictorCount: number
  residualDegreesOfFreedom: number
  coefficients: readonly {
    term: string
    estimate: number
    standardError?: number
    statistic?: number
    pValue?: number
    pValueKind?: 'raw'
    confidenceInterval?: AnalysisConfidenceInterval
  }[]
  rSquared: number
  adjustedRSquared: number
  residualStandardError: number
  regressionSumOfSquares: number | string
  residualSumOfSquares: number | string
  totalSumOfSquares: number | string
  modelFStatistic: number | null
  modelFStatisticLimit?: 'positive-infinity'
  modelFPValue: number
  fittedValues: readonly number[]
  residuals: readonly number[]
  varianceInflationFactors: readonly { variable: string; value: number | null }[]
  diagnostics: readonly AnalysisDiagnosticData[]
  warnings: readonly AnalysisIssue[]
  exactFit: boolean
}

interface QRDecomposition {
  upperTriangle: number[][]
  transformedResponse: number[]
  permutation: number[]
}

function createWarning(code: string, message: string): AnalysisIssue {
  return { code, message, severity: 'warning' }
}

function compensatedSum(values: readonly number[]): number {
  let sum = 0
  let correction = 0
  for (const value of values) {
    const adjusted = value - correction
    const next = sum + adjusted
    correction = (next - sum) - adjusted
    sum = next
  }
  return sum
}

function scaledMean(values: readonly number[], scale: number): number {
  let sum = 0
  let correction = 0
  for (const value of values) {
    const adjusted = value / scale / values.length - correction
    const next = sum + adjusted
    correction = (next - sum) - adjusted
    sum = next
  }
  return sum
}

function norm(matrix: readonly number[][], start: number, column: number): number {
  let result = 0
  for (let row = start; row < matrix.length; row += 1) result = Math.hypot(result, matrix[row][column])
  return result
}

function decomposeWithColumnPivoting(matrix: number[][], response: number[]): QRDecomposition {
  const rowCount = matrix.length
  const columnCount = matrix[0]?.length ?? 0
  const permutation = Array.from({ length: columnCount }, (_, index) => index)
  let largestInitialColumnNorm = 0
  for (let column = 0; column < columnCount; column += 1) {
    largestInitialColumnNorm = Math.max(largestInitialColumnNorm, norm(matrix, 0, column))
  }
  const rankTolerance = Number.EPSILON * Math.max(rowCount, columnCount) * largestInitialColumnNorm * 16

  for (let pivot = 0; pivot < columnCount; pivot += 1) {
    let bestColumn = pivot
    let bestNorm = norm(matrix, pivot, pivot)
    for (let column = pivot + 1; column < columnCount; column += 1) {
      const candidateNorm = norm(matrix, pivot, column)
      if (candidateNorm > bestNorm) {
        bestNorm = candidateNorm
        bestColumn = column
      }
    }
    if (bestNorm <= rankTolerance) {
      throw new RangeError('The selected predictors are perfectly or numerically collinear; no unique regression coefficients can be reported.')
    }

    if (bestColumn !== pivot) {
      for (let row = 0; row < rowCount; row += 1) {
        const value = matrix[row][pivot]
        matrix[row][pivot] = matrix[row][bestColumn]
        matrix[row][bestColumn] = value
      }
      const permutationValue = permutation[pivot]
      permutation[pivot] = permutation[bestColumn]
      permutation[bestColumn] = permutationValue
    }

    const reflector = new Array<number>(rowCount - pivot)
    for (let row = pivot; row < rowCount; row += 1) reflector[row - pivot] = matrix[row][pivot]
    const columnNorm = norm(matrix, pivot, pivot)
    reflector[0] += reflector[0] >= 0 ? columnNorm : -columnNorm
    let reflectorSquaredNorm = 0
    for (const value of reflector) reflectorSquaredNorm += value * value
    if (reflectorSquaredNorm === 0 || !Number.isFinite(reflectorSquaredNorm)) {
      throw new RangeError('The regression design matrix could not be decomposed reliably.')
    }
    const multiplier = 2 / reflectorSquaredNorm

    for (let column = pivot; column < columnCount; column += 1) {
      let projection = 0
      for (let row = pivot; row < rowCount; row += 1) {
        projection += reflector[row - pivot] * matrix[row][column]
      }
      const factor = multiplier * projection
      for (let row = pivot; row < rowCount; row += 1) {
        matrix[row][column] -= factor * reflector[row - pivot]
      }
    }
    let responseProjection = 0
    for (let row = pivot; row < rowCount; row += 1) {
      responseProjection += reflector[row - pivot] * response[row]
    }
    const responseFactor = multiplier * responseProjection
    for (let row = pivot; row < rowCount; row += 1) {
      response[row] -= responseFactor * reflector[row - pivot]
    }
    for (let row = pivot + 1; row < rowCount; row += 1) matrix[row][pivot] = 0
  }

  return { upperTriangle: matrix, transformedResponse: response, permutation }
}

function invertUpperTriangle(upperTriangle: readonly number[][], permutation: readonly number[]): number[][] {
  const size = permutation.length
  const inverse = Array.from({ length: size }, () => new Array<number>(size).fill(0))
  for (let targetColumn = 0; targetColumn < size; targetColumn += 1) {
    const solution = new Array<number>(size).fill(0)
    for (let row = size - 1; row >= 0; row -= 1) {
      let value = row === targetColumn ? 1 : 0
      for (let column = row + 1; column < size; column += 1) {
        value -= upperTriangle[row][column] * solution[column]
      }
      solution[row] = value / upperTriangle[row][row]
      if (!Number.isFinite(solution[row])) {
        throw new RangeError('Regression coefficient uncertainty could not be represented as finite values.')
      }
    }
    for (let row = 0; row < size; row += 1) inverse[row][targetColumn] = solution[row]
  }

  const covariance = Array.from({ length: size }, () => new Array<number>(size).fill(0))
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      let value = 0
      for (let term = 0; term < size; term += 1) value += inverse[row][term] * inverse[column][term]
      covariance[permutation[row]][permutation[column]] = value
    }
  }
  return covariance
}

function finiteProduct(value: number, scale: number, label: string): number {
  if (value === 0) return 0
  const product = value * scale
  if (Number.isFinite(product) && product !== 0) return product
  const logarithm = Math.log(Math.abs(value)) + Math.log(scale)
  if (logarithm > Math.log(Number.MAX_VALUE) || logarithm < Math.log(Number.MIN_VALUE)) {
    throw new RangeError(`${label} is outside the representable JavaScript number range.`)
  }
  const result = Math.sign(value) * Math.exp(logarithm)
  if (!Number.isFinite(result) || result === 0) {
    throw new RangeError(`${label} is outside the representable JavaScript number range.`)
  }
  return result
}

function finiteProductRatio(value: number, numerator: number, denominator: number, label: string): number {
  if (value === 0) return 0
  const direct = (value * numerator) / denominator
  if (Number.isFinite(direct) && direct !== 0) return direct
  const logarithm = Math.log(Math.abs(value)) + Math.log(numerator) - Math.log(denominator)
  if (logarithm > Math.log(Number.MAX_VALUE) || logarithm < Math.log(Number.MIN_VALUE)) {
    throw new RangeError(`${label} is outside the representable JavaScript number range.`)
  }
  const result = Math.sign(value) * Math.exp(logarithm)
  if (!Number.isFinite(result) || result === 0) {
    throw new RangeError(`${label} is outside the representable JavaScript number range.`)
  }
  return result
}

function scaledSumOfSquares(value: number, scale: number): number | string {
  if (value === 0) return 0
  const root = Math.sqrt(value) * scale
  const sumOfSquares = root * root
  if (Number.isFinite(sumOfSquares) && sumOfSquares !== 0) return sumOfSquares
  const logarithm = Math.log10(value) + 2 * Math.log10(scale)
  const exponent = Math.floor(logarithm)
  const mantissa = 10 ** (logarithm - exponent)
  return `≈${mantissa.toPrecision(7)}e${exponent >= 0 ? '+' : ''}${exponent} (outside double range)`
}

function inverseStandardNormal(probability: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const lowerCutoff = 0.02425
  const upperCutoff = 1 - lowerCutoff

  if (probability < lowerCutoff) {
    const q = Math.sqrt(-2 * Math.log(probability))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (probability > upperCutoff) {
    const q = Math.sqrt(-2 * Math.log(1 - probability))
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  const q = probability - 0.5
  const r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
    / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

function makeQQPlot(residuals: readonly number[], residualStandardError: number): AnalysisDiagnosticData {
  const stride = Math.max(1, Math.ceil((residuals.length - 1) / (qqPlotMaximumPoints - 1)))
  const sortedSample: number[] = []
  for (let index = 0; index < residuals.length; index += stride) {
    sortedSample.push(residuals[index] / (residualStandardError || 1))
  }
  if (sortedSample[sortedSample.length - 1] !== residuals[residuals.length - 1] / (residualStandardError || 1)) {
    sortedSample.push(residuals[residuals.length - 1] / (residualStandardError || 1))
  }
  sortedSample.sort((left, right) => left - right)
  const x: number[] = []
  const y: number[] = []
  for (let index = 0; index < sortedSample.length; index += 1) {
    x.push(inverseStandardNormal((index + 0.5) / sortedSample.length))
    y.push(sortedSample[index])
  }
  return { id: 'normal-qq', label: 'Normal Q-Q', kind: 'qq-plot', x, y }
}

export function calculateLinearRegression(
  dependentValues: readonly number[],
  predictors: readonly RegressionPredictor[],
): LinearRegressionCalculation {
  if (predictors.length === 0) throw new RangeError('Linear regression requires at least one independent variable.')
  if (dependentValues.some((value) => !Number.isFinite(value))) {
    throw new RangeError('Linear regression accepts only finite numeric observations.')
  }
  if (predictors.some(({ values }) => values.length !== dependentValues.length)) {
    throw new RangeError('All regression variables must have the same number of observations.')
  }
  if (predictors.some(({ values }) => values.some((value) => !Number.isFinite(value)))) {
    throw new RangeError('Linear regression accepts only finite numeric observations.')
  }
  if (new Set(predictors.map(({ name }) => name)).size !== predictors.length) {
    throw new RangeError('Each independent variable must be selected only once.')
  }

  const sampleSize = dependentValues.length
  const predictorCount = predictors.length
  const parameterCount = predictorCount + 1
  const residualDegreesOfFreedom = sampleSize - parameterCount
  if (residualDegreesOfFreedom <= 0) {
    throw new RangeError(`Linear regression requires more complete observations than estimated parameters (${parameterCount}).`)
  }

  let dependentScale = 0
  for (const value of dependentValues) dependentScale = Math.max(dependentScale, Math.abs(value))
  if (dependentScale === 0 || dependentValues.every((value) => value === dependentValues[0])) {
    throw new RangeError('Linear regression is undefined when the dependent variable is constant.')
  }
  const dependentMean = scaledMean(dependentValues, dependentScale)

  const predictorScales: number[] = []
  const predictorMeans: number[] = []
  const centeredPredictors: number[][] = []
  for (const predictor of predictors) {
    let scale = 0
    for (const value of predictor.values) scale = Math.max(scale, Math.abs(value))
    if (scale === 0) {
      throw new RangeError(`Linear regression is undefined because predictor "${predictor.name}" is constant.`)
    }
    const mean = scaledMean(predictor.values, scale)
    const centered = predictor.values.map((value) => value / scale - mean)
    if (centered.every((value) => value === 0)) {
      throw new RangeError(`Linear regression is undefined because predictor "${predictor.name}" is constant.`)
    }
    predictorScales.push(scale)
    predictorMeans.push(mean)
    centeredPredictors.push(centered)
  }

  const normalizedResponse = dependentValues.map((value) => value / dependentScale - dependentMean)
  const designMatrix = Array.from({ length: sampleSize }, (_, row) => {
    const values = new Array<number>(parameterCount).fill(0)
    values[0] = 1
    for (let predictorIndex = 0; predictorIndex < predictorCount; predictorIndex += 1) {
      values[predictorIndex + 1] = centeredPredictors[predictorIndex][row]
    }
    return values
  })

  const decomposition = decomposeWithColumnPivoting(designMatrix, normalizedResponse)
  const upperTriangle = decomposition.upperTriangle
  const pivotedCoefficients = new Array<number>(parameterCount).fill(0)
  for (let row = parameterCount - 1; row >= 0; row -= 1) {
    let value = decomposition.transformedResponse[row]
    for (let column = row + 1; column < parameterCount; column += 1) {
      value -= upperTriangle[row][column] * pivotedCoefficients[column]
    }
    pivotedCoefficients[row] = value / upperTriangle[row][row]
    if (!Number.isFinite(pivotedCoefficients[row])) {
      throw new RangeError('Regression coefficients could not be represented as finite values.')
    }
  }
  const normalizedCoefficients = new Array<number>(parameterCount)
  for (let index = 0; index < parameterCount; index += 1) {
    normalizedCoefficients[decomposition.permutation[index]] = pivotedCoefficients[index]
  }

  const normalizedSlopes = normalizedCoefficients.slice(1)
  const normalizedIntercept = dependentMean - normalizedSlopes.reduce(
    (sum, coefficient, index) => sum + coefficient * predictorMeans[index],
    -normalizedCoefficients[0],
  )
  const intercept = finiteProduct(normalizedIntercept, dependentScale, 'Regression intercept')
  const slopes = normalizedSlopes.map((coefficient, index) => finiteProductRatio(
    coefficient,
    dependentScale,
    predictorScales[index],
    `Coefficient for "${predictors[index].name}"`,
  ))

  const normalizedFittedValues = new Array<number>(sampleSize)
  const normalizedResiduals = new Array<number>(sampleSize)
  let maximumAbsoluteResidual = 0
  for (let row = 0; row < sampleSize; row += 1) {
    let fitted = dependentMean + normalizedCoefficients[0]
    for (let predictorIndex = 0; predictorIndex < predictorCount; predictorIndex += 1) {
      fitted += normalizedSlopes[predictorIndex] * centeredPredictors[predictorIndex][row]
    }
    const residual = dependentValues[row] / dependentScale - fitted
    normalizedFittedValues[row] = fitted
    normalizedResiduals[row] = residual
    maximumAbsoluteResidual = Math.max(maximumAbsoluteResidual, Math.abs(residual))
  }

  const exactFit = maximumAbsoluteResidual <= 64 * Number.EPSILON
  if (exactFit) {
    for (let row = 0; row < sampleSize; row += 1) {
      normalizedFittedValues[row] = dependentValues[row] / dependentScale
      normalizedResiduals[row] = 0
    }
  }

  const totalSumSquaresNormalized = compensatedSum(normalizedResponse.map((value) => value * value))
  const residualSumSquaresNormalized = exactFit
    ? 0
    : compensatedSum(normalizedResiduals.map((value) => value * value))
  const regressionSumSquaresNormalized = totalSumSquaresNormalized - residualSumSquaresNormalized
  const sumSquaresTolerance = 64 * Number.EPSILON * totalSumSquaresNormalized
  if (regressionSumSquaresNormalized < -sumSquaresTolerance) {
    throw new RangeError('The regression fit produced an invalid sum of squares; the design may be numerically unstable.')
  }
  const nonNegativeRegressionSumSquares = Math.max(0, regressionSumSquaresNormalized)
  let rSquared = 1 - residualSumSquaresNormalized / totalSumSquaresNormalized
  if (rSquared < -1e-12 || rSquared > 1 + 1e-12 || !Number.isFinite(rSquared)) {
    throw new RangeError('The coefficient of determination could not be represented reliably.')
  }
  rSquared = Math.max(0, Math.min(1, rSquared))
  const adjustedRSquared = 1 - (1 - rSquared) * (sampleSize - 1) / residualDegreesOfFreedom
  const residualStandardError = exactFit
    ? 0
    : finiteProduct(Math.sqrt(residualSumSquaresNormalized / residualDegreesOfFreedom), dependentScale, 'Residual standard error')
  const regressionSumOfSquares = scaledSumOfSquares(nonNegativeRegressionSumSquares, dependentScale)
  const residualSumOfSquares = scaledSumOfSquares(residualSumSquaresNormalized, dependentScale)
  const totalSumOfSquares = scaledSumOfSquares(totalSumSquaresNormalized, dependentScale)

  const modelFUnbounded = exactFit
    ? Number.POSITIVE_INFINITY
    : (nonNegativeRegressionSumSquares / predictorCount) / (residualSumSquaresNormalized / residualDegreesOfFreedom)
  const modelFStatistic = Number.isFinite(modelFUnbounded) ? modelFUnbounded : null
  const modelFStatisticLimit = modelFStatistic === null ? 'positive-infinity' as const : undefined
  const modelFPValue = modelFStatistic === null
    ? 0
    : fDistributionSurvivalPValue(modelFStatistic, predictorCount, residualDegreesOfFreedom)

  const covariance = invertUpperTriangle(upperTriangle, decomposition.permutation)
  const coefficients: LinearRegressionCalculation['coefficients'][number][] = []
  const estimateRows = [intercept, ...slopes]
  const terms = ['Intercept', ...predictors.map(({ name }) => name)]
  const warnings: AnalysisIssue[] = []
  if (!exactFit && modelFStatistic === null) {
    warnings.push(createWarning(
      'model-f-statistic-overflow',
      'The finite model F-statistic exceeds the JavaScript number range and is represented by its positive-infinity limit.',
    ))
  } else if (modelFStatistic !== null && modelFPValue === 0) {
    warnings.push(createWarning(
      'model-p-value-underflow',
      'The model p-value is below the representable JavaScript number range; the displayed numeric value is zero.',
    ))
  }
  if (exactFit) {
    for (let coefficientIndex = 0; coefficientIndex < parameterCount; coefficientIndex += 1) {
      coefficients.push({
        term: terms[coefficientIndex],
        estimate: estimateRows[coefficientIndex],
      })
    }
    warnings.push(createWarning(
      'perfect-fit-inference-unavailable',
      'The model fits these observations to double-precision tolerance; residual-based standard errors, coefficient tests, and confidence intervals are undefined.',
    ))
  } else {
    const tCritical = studentTCriticalValue(confidenceLevel, residualDegreesOfFreedom)
    let interceptVarianceFactor = covariance[0][0]
    for (let left = 0; left < predictorCount; left += 1) {
      interceptVarianceFactor -= 2 * predictorMeans[left] * covariance[0][left + 1]
      for (let right = 0; right < predictorCount; right += 1) {
        interceptVarianceFactor += predictorMeans[left] * predictorMeans[right]
          * covariance[left + 1][right + 1]
      }
    }
    if (interceptVarianceFactor < 0 && Math.abs(interceptVarianceFactor) <= 64 * Number.EPSILON * covariance[0][0]) {
      interceptVarianceFactor = 0
    }
    if (interceptVarianceFactor < 0) {
      throw new RangeError('The intercept standard error could not be calculated reliably.')
    }

    for (let coefficientIndex = 0; coefficientIndex < parameterCount; coefficientIndex += 1) {
      const varianceFactor = coefficientIndex === 0
        ? interceptVarianceFactor
        : covariance[coefficientIndex][coefficientIndex]
      const normalizedStandardError = Math.sqrt(
        (residualSumSquaresNormalized / residualDegreesOfFreedom) * varianceFactor,
      )
      const standardError = coefficientIndex === 0
        ? finiteProduct(normalizedStandardError, dependentScale, `Standard error for ${terms[coefficientIndex]}`)
        : finiteProductRatio(
          normalizedStandardError,
          dependentScale,
          predictorScales[coefficientIndex - 1],
          `Standard error for ${terms[coefficientIndex]}`,
        )
      const statistic = estimateRows[coefficientIndex] / standardError
      const pValue = twoSidedStudentTPValue(statistic, residualDegreesOfFreedom)
      if (Number.isFinite(statistic) && pValue === 0) {
        warnings.push(createWarning(
          'coefficient-p-value-underflow',
          `The p-value for "${terms[coefficientIndex]}" is below the representable JavaScript number range; the displayed numeric value is zero.`,
        ))
      }
      const margin = tCritical * standardError
      const lower = estimateRows[coefficientIndex] - margin
      const upper = estimateRows[coefficientIndex] + margin
      if (![statistic, pValue, margin, lower, upper].every(Number.isFinite) || lower > upper) {
        throw new RangeError(`Inference for ${terms[coefficientIndex]} could not be represented as finite values.`)
      }
      const interval: AnalysisConfidenceInterval = {
        estimateId: `coefficient-${coefficientIndex}`,
        lower,
        upper,
        level: confidenceLevel,
      }
      coefficients.push({
        term: terms[coefficientIndex],
        estimate: estimateRows[coefficientIndex],
        standardError,
        statistic,
        pValue,
        pValueKind: 'raw',
        confidenceInterval: interval,
      })
    }
  }

  const varianceInflationFactors = predictors.map((predictor, predictorIndex) => {
    const varianceFactor = covariance[predictorIndex + 1][predictorIndex + 1]
    const centeredSumSquares = compensatedSum(centeredPredictors[predictorIndex].map((value) => value * value))
    const value = varianceFactor * centeredSumSquares
    const adjustedValue = Number.isFinite(value) && value <= 1 + 64 * Number.EPSILON ? 1 : value
    return { variable: predictor.name, value: Number.isFinite(adjustedValue) ? Math.max(1, adjustedValue) : null }
  })
  for (const { variable, value } of varianceInflationFactors) {
    if (value !== null && value >= vifWarningThreshold) {
      warnings.push(createWarning(
        'potential-multicollinearity',
        `Predictor "${variable}" has VIF ${value.toPrecision(4)}; values of 5 or more are a heuristic warning, not a universal cutoff.`,
      ))
    } else if (value === null) {
      warnings.push(createWarning(
        'vif-outside-numeric-range',
        `The VIF for "${variable}" is outside the representable numeric range.`,
      ))
    }
  }

  const fittedValues = normalizedFittedValues.map((value) => finiteProduct(value, dependentScale, 'Fitted value'))
  const residuals = normalizedResiduals.map((value) => finiteProduct(value, dependentScale, 'Residual'))
  const diagnostics: AnalysisDiagnosticData[] = [
    {
      id: 'residuals-vs-fitted',
      label: 'Residuals vs fitted',
      kind: 'scatter',
      x: fittedValues,
      y: residuals,
    },
    {
      id: 'residual-distribution',
      label: 'Residual distribution',
      kind: 'histogram',
      x: residuals,
    },
    makeQQPlot(residuals, residualStandardError),
  ]

  if (predictorCount === 1) {
    const predictorValues = predictors[0].values
    let minimum = Number.POSITIVE_INFINITY
    let maximum = Number.NEGATIVE_INFINITY
    for (const value of predictorValues) {
      minimum = Math.min(minimum, value)
      maximum = Math.max(maximum, value)
    }
    const lineX = [minimum, maximum]
    const lineY = lineX.map((value) => {
      const normalizedX = value / predictorScales[0]
      const fittedNormalized = dependentMean + normalizedCoefficients[0]
        + normalizedSlopes[0] * (normalizedX - predictorMeans[0])
      return finiteProduct(fittedNormalized, dependentScale, 'Regression line value')
    })
    diagnostics.unshift(
      {
        id: 'observed-values',
        label: 'Observed values',
        kind: 'scatter',
        x: Array.from(predictorValues),
        y: Array.from(dependentValues),
      },
      {
        id: 'fitted-line',
        label: 'Fitted regression line',
        kind: 'regression-line',
        x: lineX,
        y: lineY,
      },
    )
  }

  return {
    sampleSize,
    predictorCount,
    residualDegreesOfFreedom,
    coefficients,
    rSquared,
    adjustedRSquared,
    residualStandardError,
    regressionSumOfSquares,
    residualSumOfSquares,
    totalSumOfSquares,
    modelFStatistic,
    modelFStatisticLimit,
    modelFPValue,
    fittedValues,
    residuals,
    varianceInflationFactors,
    diagnostics,
    warnings,
    exactFit,
  }
}

function validateLinearRegressionInput(
  input: AnalysisInput,
  _definition: AnalysisDefinition,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  const dependentVariable = input.variables.dependent?.[0]
  const predictors = input.variables.predictors ?? []
  const errors: AnalysisIssue[] = []

  if (dependentVariable && predictors.includes(dependentVariable)) {
    errors.push({
      code: 'dependent-variable-used-as-predictor',
      message: 'The dependent variable cannot also be selected as an independent variable.',
      severity: 'error',
      field: 'variables.predictors',
      variable: dependentVariable,
    })
  }
  if (new Set(predictors).size !== predictors.length) {
    errors.push({
      code: 'duplicate-regression-predictor',
      message: 'Each independent variable must be selected only once.',
      severity: 'error',
      field: 'variables.predictors',
    })
  }
  if (errors.length > 0) return createAnalysisValidationResult(errors)
  if (!baseValidation?.valid || !baseValidation.completeCaseRowIndices?.length) {
    return createAnalysisValidationResult()
  }

  const rowIndices = baseValidation.completeCaseRowIndices
  if (rowIndices.length <= predictors.length + 1) {
    errors.push({
      code: 'insufficient-regression-degrees-of-freedom',
      message: `Regression requires more complete observations than the ${predictors.length + 1} estimated parameter(s).`,
      severity: 'error',
      field: 'variables',
    })
    return createAnalysisValidationResult(errors)
  }

  const variableNames = [dependentVariable, ...predictors].filter((name): name is string => Boolean(name))
  for (const variableName of variableNames) {
    const firstValue = input.dataset.rows[rowIndices[0]][variableName]
    if (rowIndices.every((rowIndex) => input.dataset.rows[rowIndex][variableName] === firstValue)) {
      errors.push({
        code: variableName === dependentVariable ? 'constant-regression-response' : 'constant-regression-predictor',
        message: variableName === dependentVariable
          ? 'Regression is undefined because the dependent variable is constant across complete observations.'
          : `Regression is undefined because predictor "${variableName}" is constant across complete observations.`,
        severity: 'error',
        field: 'variables',
        variable: variableName,
      })
    }
  }
  return createAnalysisValidationResult(errors)
}

function computeLinearRegression(
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  const dependentVariable = input.variables.dependent?.[0]
  const predictorNames = input.variables.predictors ?? []
  if (!dependentVariable || predictorNames.length === 0) {
    throw new Error('Linear regression requires one dependent variable and at least one independent variable.')
  }

  const dependentValues = new Array<number>(context.completeCaseRowIndices.length)
  const predictors = predictorNames.map((name) => ({
    name,
    values: new Array<number>(context.completeCaseRowIndices.length),
  }))
  for (let index = 0; index < context.completeCaseRowIndices.length; index += 1) {
    const row = input.dataset.rows[context.completeCaseRowIndices[index]]
    const dependentValue = row[dependentVariable]
    if (typeof dependentValue !== 'number' || !Number.isFinite(dependentValue)) {
      throw new RangeError('Regression received a non-finite or non-numeric complete observation.')
    }
    dependentValues[index] = dependentValue
    for (let predictorIndex = 0; predictorIndex < predictorNames.length; predictorIndex += 1) {
      const predictorValue = row[predictorNames[predictorIndex]]
      if (typeof predictorValue !== 'number' || !Number.isFinite(predictorValue)) {
        throw new RangeError('Regression received a non-finite or non-numeric complete observation.')
      }
      predictors[predictorIndex].values[index] = predictorValue
    }
  }

  const calculation = calculateLinearRegression(dependentValues, predictors)
  const coefficients = calculation.coefficients.map((coefficient) => ({
    ...coefficient,
    ...(coefficient.pValue === undefined ? {} : { pValueKind: 'raw' as const }),
    confidenceInterval: coefficient.confidenceInterval
      ? { ...coefficient.confidenceInterval, estimateId: `coefficient-${coefficient.term}` }
      : undefined,
  }))
  const warnings = [...calculation.warnings]
  if (calculation.modelFStatistic === 0) {
    warnings.push(createWarning(
      'zero-regression-sum-of-squares',
      'The predictors explain no variation in the response in this sample; the model F-statistic is zero.',
    ))
  }

  const residualMean = compensatedSum(calculation.residuals.map((value) => value / calculation.sampleSize))
  let residualMinimum = Number.POSITIVE_INFINITY
  let residualMaximum = Number.NEGATIVE_INFINITY
  for (const value of calculation.residuals) {
    residualMinimum = Math.min(residualMinimum, value)
    residualMaximum = Math.max(residualMaximum, value)
  }

  const coefficientTable = {
    columns: [
      { key: 'term', label: 'Term' },
      { key: 'estimate', label: 'Estimate' },
      { key: 'standardError', label: 'Standard error' },
      { key: 'statistic', label: 't statistic' },
      { key: 'pValue', label: 'Two-sided p-value' },
      { key: 'lower', label: '95% CI lower' },
      { key: 'upper', label: '95% CI upper' },
    ],
    rows: coefficients.map((coefficient) => ({
      term: coefficient.term,
      estimate: coefficient.estimate,
      standardError: coefficient.standardError ?? null,
      statistic: coefficient.statistic ?? null,
      pValue: coefficient.pValue ?? null,
      lower: coefficient.confidenceInterval?.lower ?? null,
      upper: coefficient.confidenceInterval?.upper ?? null,
    })),
  }
  const modelTable = {
    columns: [
      { key: 'source', label: 'Source' },
      { key: 'degreesOfFreedom', label: 'Degrees of freedom' },
      { key: 'sumOfSquares', label: 'Sum of squares' },
    ],
    rows: [
      { source: 'Regression', degreesOfFreedom: calculation.predictorCount, sumOfSquares: calculation.regressionSumOfSquares },
      { source: 'Residual', degreesOfFreedom: calculation.residualDegreesOfFreedom, sumOfSquares: calculation.residualSumOfSquares },
      { source: 'Total', degreesOfFreedom: calculation.sampleSize - 1, sumOfSquares: calculation.totalSumOfSquares },
    ],
  }
  const residualTable = {
    columns: [
      { key: 'statistic', label: 'Residual summary' },
      { key: 'value', label: 'Value' },
    ],
    rows: [
      { statistic: 'Mean', value: residualMean },
      { statistic: 'Minimum', value: residualMinimum },
      { statistic: 'Maximum', value: residualMaximum },
      { statistic: 'Residual standard error', value: calculation.residualStandardError },
    ],
  }
  const vifTable = {
    columns: [
      { key: 'variable', label: 'Predictor' },
      { key: 'vif', label: 'Variance inflation factor' },
    ],
    rows: calculation.varianceInflationFactors.map(({ variable, value }) => ({ variable, vif: value })),
  }

  return {
    schemaVersion: 1,
    analysisId: LINEAR_REGRESSION_ID,
    summary: `${calculation.predictorCount === 1 ? 'Simple' : 'Multiple'} linear regression for ${dependentVariable} using ${calculation.sampleSize} complete observation(s).`,
    estimates: [
      { id: 'r-squared', label: 'R-squared', value: calculation.rSquared },
      { id: 'adjusted-r-squared', label: 'Adjusted R-squared', value: calculation.adjustedRSquared },
      { id: 'residual-standard-error', label: 'Residual standard error', value: calculation.residualStandardError },
    ],
    testStatistic: {
      name: 'Model F-statistic',
      value: calculation.modelFStatistic,
      ...(calculation.modelFStatisticLimit ? { limit: calculation.modelFStatisticLimit } : {}),
      pValue: calculation.modelFPValue,
      pValueKind: 'raw',
      degreesOfFreedom: {
        numerator: calculation.predictorCount,
        denominator: calculation.residualDegreesOfFreedom,
      },
    },
    sampleSizes: [{ n: calculation.sampleSize }],
    coefficients,
    tables: [coefficientTable, modelTable, residualTable, vifTable],
    diagnostics: calculation.diagnostics,
    assumptionChecks: [
      { id: 'linearity', label: 'Linearity', status: 'not-tested', detail: 'The residuals-versus-fitted plot can reveal patterns but cannot establish linearity.' },
      { id: 'independence', label: 'Independent observations', status: 'not-tested', detail: 'Independence depends on study design and is not established by these diagnostics.' },
      { id: 'homoscedasticity', label: 'Constant residual variance', status: 'not-tested', detail: 'The residuals-versus-fitted plot is descriptive and does not prove constant variance.' },
      { id: 'residual-normality', label: 'Normal residuals for inference', status: 'not-tested', detail: 'The normal Q-Q plot is a visual diagnostic, not a formal assumption test.' },
    ],
    warnings,
    metadata: {
      dependentVariable,
      predictorCount: calculation.predictorCount,
      missingObservations: context.missingObservationCount,
      residualDegreesOfFreedom: calculation.residualDegreesOfFreedom,
      confidenceLevel,
      coefficientInference: calculation.exactFit ? 'unavailable for a perfect fit' : 'two-sided Student-t tests and 95% confidence intervals',
      modelInference: 'overall F test against the intercept-only model',
      coefficientPValueMethod: 'two-sided Student-t distribution with residual degrees of freedom',
      modelPValueMethod: 'F-distribution survival probability',
      vifWarningThreshold,
      qqPlotPointLimit: qqPlotMaximumPoints,
      qqPlotSampling: 'deterministic systematic sample of at most 2000 standardized residuals',
    },
  }
}

export const linearRegressionAnalysis = analysisRegistry.get(LINEAR_REGRESSION_ID) ?? analysisRegistry.register({
  id: LINEAR_REGRESSION_ID,
  name: 'Linear Regression',
  description: 'Fit a simple or multiple ordinary least-squares model and inspect coefficient and residual diagnostics.',
  category: 'regression',
  requiredVariableCount: 2,
  minimumSampleSize: 3,
  variableRequirements: [
    { key: 'dependent', label: 'Dependent variable', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
    { key: 'predictors', label: 'Independent variables', acceptedTypes: ['number'], minCount: 1 },
  ],
  validateInput: validateLinearRegressionInput,
  compute: computeLinearRegression,
  resultSchema: {
    sections: ['summary', 'estimates', 'testStatistic', 'sampleSizes', 'coefficients', 'tables', 'diagnostics', 'assumptionChecks', 'warnings', 'metadata'],
  },
  visualizations: ['table', 'scatter', 'histogram', 'qq-plot', 'residual-plot'],
})
