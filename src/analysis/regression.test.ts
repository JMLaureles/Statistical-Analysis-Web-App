import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError, analysisRegistry, calculateLinearRegression, LINEAR_REGRESSION_ID } from './index'
import type { RegressionPredictor } from './index'

function createPredictor(name: string, values: readonly number[]): RegressionPredictor {
  return { name, values }
}

function createDataset(rows: Record<string, number | null>[]): Dataset {
  const names = Object.keys(rows[0] ?? {})
  return {
    name: 'regression fixture',
    variables: names.map((name) => ({
      name,
      type: 'number',
      missing: rows.filter((row) => row[name] === null).length,
      unique: new Set(rows.map((row) => row[name])).size,
    })),
    rows,
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

function executeRegression(dataset: Dataset, dependent: string, predictors: string[]) {
  return analysisRegistry.execute(LINEAR_REGRESSION_ID, {
    dataset,
    variables: { dependent: [dependent], predictors },
  })
}

describe('linear regression', () => {
  it('matches SciPy test values cross-checked against R lm for a noisy simple regression', () => {
    const x = [151, 174, 138, 186, 128, 136, 179, 163, 152, 131]
    const y = [63, 81, 56, 91, 47, 57, 76, 72, 62, 48]
    const result = calculateLinearRegression(y, [createPredictor('x', x)])
    const intercept = result.coefficients[0]
    const slope = result.coefficients[1]

    expect(slope.estimate).toBeCloseTo(0.6746104491292, 11)
    expect(intercept.estimate).toBeCloseTo(-38.4550870760770, 10)
    expect(result.rSquared).toBeCloseTo(0.95478224775, 10)
    expect(slope.standardError).toBeCloseTo(0.0519051424731, 10)
    expect(intercept.standardError).toBeCloseTo(8.0490133029927, 9)
    expect(slope.pValue).toBeCloseTo(1.16440531074e-6, 12)
    expect(result.modelFPValue).toBeCloseTo(1.16440531074e-6, 12)
    expect(result.residualDegreesOfFreedom).toBe(8)
  })

  it('matches exact multiple-regression coefficients, model statistics, intervals, and VIFs', () => {
    const x1 = [-1, -1, -1, -1, 1, 1, 1, 1]
    const x2 = [-1, -1, 1, 1, -1, -1, 1, 1]
    const errors = [1, -1, 1, -1, 1, -1, 1, -1]
    const y = x1.map((value, index) => 5 + 2 * value - 3 * x2[index] + errors[index])
    const result = calculateLinearRegression(y, [
      createPredictor('x1', x1),
      createPredictor('x2', x2),
    ])
    const [intercept, slope1, slope2] = result.coefficients
    const criticalValue = 2.570581835636314
    const expectedStandardError = Math.sqrt(0.2)

    expect(intercept.estimate).toBeCloseTo(5, 12)
    expect(slope1.estimate).toBeCloseTo(2, 12)
    expect(slope2.estimate).toBeCloseTo(-3, 12)
    expect(intercept.standardError).toBeCloseTo(expectedStandardError, 12)
    expect(slope1.standardError).toBeCloseTo(expectedStandardError, 12)
    expect(slope2.standardError).toBeCloseTo(expectedStandardError, 12)
    expect(slope1.confidenceInterval?.lower).toBeCloseTo(2 - criticalValue * expectedStandardError, 11)
    expect(slope1.confidenceInterval?.upper).toBeCloseTo(2 + criticalValue * expectedStandardError, 11)
    expect(result.rSquared).toBeCloseTo(13 / 14, 12)
    expect(result.adjustedRSquared).toBeCloseTo(0.9, 12)
    expect(result.residualStandardError).toBeCloseTo(Math.sqrt(1.6), 12)
    expect(result.regressionSumOfSquares).toBeCloseTo(104, 10)
    expect(result.residualSumOfSquares).toBeCloseTo(8, 10)
    expect(result.totalSumOfSquares).toBeCloseTo(112, 10)
    expect(result.modelFStatistic).toBeCloseTo(32.5, 12)
    expect(result.modelFPValue).toBeCloseTo(Math.pow(1 / 14, 2.5), 12)
    expect(result.varianceInflationFactors).toEqual([
      { variable: 'x1', value: 1 },
      { variable: 'x2', value: 1 },
    ])
    result.residuals.forEach((value, index) => expect(value).toBeCloseTo(errors[index], 12))
  })

  it('reports exact fits without inventing residual-based inference', () => {
    const result = calculateLinearRegression([5, 7, 9, 11], [
      createPredictor('x', [0, 1, 2, 3]),
    ])

    expect(result.coefficients[0].estimate).toBeCloseTo(5, 12)
    expect(result.coefficients[1].estimate).toBeCloseTo(2, 12)
    expect(result.exactFit).toBe(true)
    expect(result.residuals).toEqual([0, 0, 0, 0])
    expect(result.coefficients.every(({ standardError, pValue, confidenceInterval }) => (
      standardError === undefined && pValue === undefined && confidenceInterval === undefined
    ))).toBe(true)
    expect(result.modelFStatisticLimit).toBe('positive-infinity')
    expect(result.modelFPValue).toBe(0)
    expect(result.warnings.map(({ code }) => code)).toContain('perfect-fit-inference-unavailable')
  })

  it('rejects constant variables, rank-deficient designs, and insufficient residual degrees of freedom', () => {
    expect(() => calculateLinearRegression([2, 2, 2, 2], [createPredictor('x', [1, 2, 3, 4])]))
      .toThrow(/dependent variable is constant/)
    expect(() => calculateLinearRegression([1, 2, 3], [createPredictor('x', [1, 1, 1])]))
      .toThrow(/constant/)
    expect(() => calculateLinearRegression([2, 4, 6, 8], [
      createPredictor('x1', [1, 2, 3, 4]),
      createPredictor('x2', [3, 5, 7, 9]),
    ])).toThrow(/collinear|singular/)
    expect(() => calculateLinearRegression([1, 2, 3], [
      createPredictor('x1', [1, 2, 3]),
      createPredictor('x2', [3, 1, 2]),
    ])).toThrow(/more complete observations/)
  })

  it('flags near-collinearity without silently removing predictors', () => {
    const x1 = Array.from({ length: 10 }, (_, index) => index)
    const x2 = x1.map((value, index) => value + (index % 2 === 0 ? 0.01 : -0.01))
    const y = x1.map((value, index) => 2 + value * 3 - x2[index] * 0.25 + (index % 3) * 0.1)
    const result = calculateLinearRegression(y, [
      createPredictor('x1', x1),
      createPredictor('x2', x2),
    ])

    expect(result.varianceInflationFactors.every(({ value }) => (value ?? 0) > 5)).toBe(true)
    expect(result.warnings.some(({ code }) => code === 'potential-multicollinearity')).toBe(true)
    expect(result.coefficients.map(({ term }) => term)).toEqual(['Intercept', 'x1', 'x2'])
  })

  it('uses shared complete-case validation and rejects invalid numeric observations', () => {
    const dataset = createDataset([
      { response: 1, predictor: 1 },
      { response: null, predictor: 2 },
      { response: 5, predictor: 3 },
      { response: 7, predictor: 4 },
    ])
    const result = executeRegression(dataset, 'response', ['predictor'])

    expect(result.sampleSizes?.[0].n).toBe(3)
    expect(result.metadata?.missingObservations).toBe(1)
    expect(result.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)

    const invalidDataset = createDataset([
      { response: 1, predictor: 1 },
      { response: 2, predictor: Number.POSITIVE_INFINITY },
      { response: 3, predictor: 3 },
      { response: 4, predictor: 4 },
    ])
    expect(() => executeRegression(invalidDataset, 'response', ['predictor'])).toThrow(AnalysisInputError)
  })

  it('rejects duplicate and response-as-predictor selections through the registry', () => {
    const dataset = createDataset([
      { response: 1, x: 1 },
      { response: 3, x: 2 },
      { response: 2, x: 3 },
      { response: 5, x: 4 },
    ])
    expect(() => executeRegression(dataset, 'response', ['x', 'x'])).toThrow(AnalysisInputError)
    expect(() => executeRegression(dataset, 'response', ['response'])).toThrow(AnalysisInputError)
  })

  it('keeps large and very small-scale calculations finite and caps Q-Q display data', () => {
    const values = Array.from({ length: 20_000 }, (_, index) => index)
    const response = values.map((value, index) => 7 + 4 * value + (index % 2 === 0 ? 0.1 : -0.1))
    const large = calculateLinearRegression(response, [createPredictor('x', values)])
    const tiny = calculateLinearRegression(
      [1e-200, 3e-200, 5e-200, 7e-200],
      [createPredictor('x', [0, 1, 2, 3])],
    )
    const huge = calculateLinearRegression(
      [2e150, 4e150, 6e150, 8e150],
      [createPredictor('x', [1e150, 2e150, 3e150, 4e150])],
    )

    expect(large.sampleSize).toBe(20_000)
    expect(large.diagnostics.find(({ id }) => id === 'normal-qq')?.x.length).toBeLessThanOrEqual(2000)
    expect(large.fittedValues.every(Number.isFinite)).toBe(true)
    expect(large.residuals.every(Number.isFinite)).toBe(true)
    expect(tiny.coefficients[0].estimate / 1e-200).toBeCloseTo(1, 12)
    expect(tiny.coefficients[1].estimate / 1e-200).toBeCloseTo(2, 12)
    expect(tiny.totalSumOfSquares).toMatch(/outside double range/)
    expect(huge.coefficients[1].estimate).toBeCloseTo(2, 12)
    expect(huge.coefficients.every(({ estimate }) => Number.isFinite(estimate))).toBe(true)
  })
})
