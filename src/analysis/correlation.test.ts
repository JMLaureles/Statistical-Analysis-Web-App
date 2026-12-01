import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError } from './errors'
import { analysisRegistry } from './registry'
import {
  calculateCorrelationTrendline,
  calculateCorrelationStatistics,
  correlationAnalysis,
  CORRELATION_ANALYSIS_ID,
} from './correlation'

function createDataset(
  xValues: readonly unknown[],
  yValues: readonly unknown[],
  type: Dataset['variables'][number]['type'] = 'number',
): Dataset {
  const rows = xValues.map((x, index) => ({ x, y: yValues[index] }))
  return {
    name: 'correlation-fixture',
    rows,
    variables: [
      { name: 'x', type, missing: rows.filter((row) => row.x == null).length, unique: new Set(xValues.map(String)).size },
      { name: 'y', type, missing: rows.filter((row) => row.y == null).length, unique: new Set(yValues.map(String)).size },
    ],
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

function run(
  xValues: readonly unknown[],
  yValues: readonly unknown[],
  method: 'pearson' | 'spearman' = 'pearson',
  type: Dataset['variables'][number]['type'] = 'number',
) {
  return analysisRegistry.execute(CORRELATION_ANALYSIS_ID, {
    dataset: createDataset(xValues, yValues, type),
    variables: { x: ['x'], y: ['y'] },
    parameters: { method },
  })
}

describe('correlation analysis', () => {
  it('registers a two-numeric-variable correlation analysis with both methods', () => {
    expect(analysisRegistry.get(CORRELATION_ANALYSIS_ID)).toBe(correlationAnalysis)
    expect(correlationAnalysis.variableRequirements.map(({ acceptedTypes }) => acceptedTypes)).toEqual([
      ['number'],
      ['number'],
    ])
    expect(correlationAnalysis.visualizations).toEqual(['table', 'scatter'])
  })

  it('matches the SciPy Pearson reference coefficient and two-sided p-value', () => {
    const result = run(
      [1, 2, 3, 4, 5, 6, 7],
      [10, 9, 2.5, 6, 4, 3, 2],
    )
    const coefficient = result.estimates?.[0]
    const statistic = result.testStatistic

    expect(coefficient?.value).toBeCloseTo(-0.828503883588428, 13)
    expect(statistic?.value).toBeCloseTo(-3.3082967802491487, 12)
    expect(statistic?.pValue).toBeCloseTo(0.021280260007523286, 12)
    expect(statistic?.degreesOfFreedom).toBe(5)
    expect(result.sampleSizes).toEqual([{ n: 7 }])
    expect(result.confidenceIntervals?.[0]).toMatchObject({
      estimateId: 'correlation-coefficient',
      level: 0.95,
    })
    expect(result.confidenceIntervals?.[0].lower).toBeCloseTo(-0.9739212552869811, 12)
    expect(result.confidenceIntervals?.[0].upper).toBeCloseTo(-0.20060647400568543, 12)
  })

  it('returns zero for an exactly uncorrelated sample', () => {
    const result = run([-2, -1, 0, 1, 2], [1, -2, 0, 2, -1])

    expect(result.estimates?.[0].value).toBe(0)
    expect(result.testStatistic?.value).toBe(0)
    expect(result.testStatistic?.pValue).toBe(1)
  })

  it('handles perfect positive and negative correlations without non-finite result values', () => {
    const positive = run([1, 2, 3, 4], [3, 6, 9, 12])
    const negative = run([1, 2, 3, 4], [12, 9, 6, 3])
    const negativeSpearman = run([1, 2, 3, 4], [4, 3, 2, 1], 'spearman')

    expect(positive.estimates?.[0].value).toBe(1)
    expect(positive.testStatistic).toMatchObject({ value: null, limit: 'positive-infinity', pValue: 0 })
    expect(negative.estimates?.[0].value).toBe(-1)
    expect(negative.testStatistic).toMatchObject({ value: null, limit: 'negative-infinity', pValue: 0 })
    expect(negativeSpearman.estimates?.[0].value).toBe(-1)
    expect(negativeSpearman.testStatistic?.limit).toBe('negative-infinity')
    expect(JSON.stringify([positive, negative, negativeSpearman])).not.toMatch(/NaN|Infinity/)
  })

  it('distinguishes Pearson linear correlation from Spearman monotonic correlation', () => {
    const pearson = run([1, 2, 3, 4, 5], [1, 4, 9, 16, 25], 'pearson')
    const spearman = run([1, 2, 3, 4, 5], [1, 4, 9, 16, 25], 'spearman')

    expect(pearson.estimates?.[0].value).toBeLessThan(1)
    expect(spearman.estimates?.[0].value).toBe(1)
    expect(spearman.metadata?.method).toBe('spearman')
  })

  it('uses average ranks for ties and matches the SciPy Spearman reference example', () => {
    const result = run([1, 2, 3, 4, 5], [5, 6, 7, 8, 7], 'spearman')

    expect(result.estimates?.[0].value).toBeCloseTo(0.8207826816681233, 13)
    expect(result.testStatistic?.pValue).toBeCloseTo(0.08858700531354381, 12)
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'spearman-tied-ranks-approximation' }),
      expect.objectContaining({ code: 'spearman-small-sample-approximation' }),
    ]))
  })

  it('excludes incomplete pairs using shared validation and reports the exclusion warning', () => {
    const result = run([1, 2, null, 4, 5], [2, 4, 9, 8, 10])

    expect(result.sampleSizes).toEqual([{ n: 4 }])
    expect(result.metadata?.missingObservations).toBe(1)
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-observations-excluded' }),
    ]))
  })

  it('rejects invalid numbers, non-numeric variables, duplicate selections, and constant variables', () => {
    expect(() => run([1, 'invalid', 3], [2, 4, 6])).toThrow(AnalysisInputError)
    expect(() => run([1, 2, 3], [2, 4, 6], 'pearson', 'category')).toThrow(AnalysisInputError)
    expect(() => analysisRegistry.execute(CORRELATION_ANALYSIS_ID, {
      dataset: createDataset([1, 2, 3], [2, 4, 6]),
      variables: { x: ['x'], y: ['x'] },
    })).toThrow(/two different numerical variables/)
    expect(() => run([2, 2, 2], [1, 2, 3])).toThrow(/"x" is constant/)
    expect(() => run([1, 2, 3], [5, 5, 5])).toThrow(/"y" is constant/)
  })

  it('requires at least three complete pairs and reports when a Pearson interval is unavailable', () => {
    expect(() => run([1, 2], [2, 4])).toThrow(AnalysisInputError)
    expect(() => calculateCorrelationStatistics([1, 2], [2, 4], 'pearson')).toThrow(RangeError)

    const result = run([1, 2, 3], [2, 4, 7])
    expect(result.confidenceIntervals).toBeUndefined()
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'pearson-confidence-interval-insufficient-sample' }),
    ]))
  })

  it('handles large datasets without allocating a copy of the dataset rows', () => {
    const x = Array.from({ length: 100_000 }, (_, index) => index + 1)
    const y = x.map((value) => (value * 3) + 7)
    const result = calculateCorrelationStatistics(x, y, 'pearson')
    const rankResult = calculateCorrelationStatistics(x, y, 'spearman')

    expect(result.coefficient).toBe(1)
    expect(result.sampleSize).toBe(100_000)
    expect(result.pValue).toBe(0)
    expect(rankResult.coefficient).toBe(1)
    expect(rankResult.sampleSize).toBe(100_000)
  })

  it('scales extreme finite values safely and computes an independent visual trendline', () => {
    const extreme = calculateCorrelationStatistics(
      [-1e308, 0, 1e308],
      [1e308, 0, -1e308],
      'pearson',
    )
    const trendline = calculateCorrelationTrendline([1, 2, 3], [2, 4, 6])

    expect(extreme.coefficient).toBe(-1)
    expect(extreme.testStatisticLimit).toBe('negative-infinity')
    expect(trendline).toEqual({ x: [1, 3], y: [2, 6] })
    expect(calculateCorrelationTrendline([2, 2, 2], [1, 3, 5])).toBeNull()
  })

  it('rejects unequal lengths and non-finite observations in the pure calculation API', () => {
    expect(() => calculateCorrelationStatistics([1, 2, 3], [1, 2], 'pearson')).toThrow(RangeError)
    expect(() => calculateCorrelationStatistics([1, Number.NaN, 3], [1, 2, 3], 'spearman')).toThrow(RangeError)
    expect(() => run([1, Number.POSITIVE_INFINITY, 3], [1, 2, 3])).toThrow(AnalysisInputError)
  })
})
