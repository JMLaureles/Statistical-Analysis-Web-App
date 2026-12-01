import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError } from './errors'
import { analysisRegistry } from './registry'
import {
  calculateDescriptiveStatistics,
  descriptiveStatisticsAnalysis,
  DESCRIPTIVE_STATISTICS_ID,
  parseDescriptivePercentiles,
} from './descriptiveStatistics'

function createDataset(values: readonly unknown[], variableType: Dataset['variables'][number]['type'] = 'number'): Dataset {
  const rows = values.map((value) => ({ score: value }))
  return {
    name: 'descriptive-fixture',
    rows,
    variables: [{
      name: 'score',
      type: variableType,
      missing: rows.filter((row) => row.score == null || String(row.score).toLowerCase() === 'na').length,
      unique: new Set(values.map(String)).size,
    }],
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

function run(values: readonly unknown[], percentiles = '5, 10, 25, 50, 75, 90, 95') {
  return analysisRegistry.execute(DESCRIPTIVE_STATISTICS_ID, {
    dataset: createDataset(values),
    variables: { value: ['score'] },
    parameters: { percentiles },
  })
}

describe('descriptive statistics', () => {
  it('registers a one-numeric-variable analysis with table, histogram, and box-plot outputs', () => {
    expect(analysisRegistry.get(DESCRIPTIVE_STATISTICS_ID)).toBe(descriptiveStatisticsAnalysis)
    expect(descriptiveStatisticsAnalysis.variableRequirements[0].acceptedTypes).toEqual(['number'])
    expect(descriptiveStatisticsAnalysis.visualizations).toEqual(['table', 'histogram', 'box-plot'])
  })

  it('calculates central tendency, dispersion, and Type 7 position measures for a known dataset', () => {
    const result = run([1, 2, 2, 4, 7])
    const summary = result.descriptiveSummaries?.[0]

    expect(summary).toMatchObject({
      n: 5,
      median: 2,
      mode: 2,
      minimum: 1,
      maximum: 7,
      range: 6,
      varianceKind: 'sample',
      interquartileRange: 2,
    })
    expect(summary?.mean).toBeCloseTo(3.2, 12)
    expect(summary?.variance).toBeCloseTo(5.7, 12)
    expect(summary?.standardDeviation).toBeCloseTo(Math.sqrt(5.7), 12)
    expect(summary?.quantiles).toEqual(expect.arrayContaining([
      { probability: 0.25, value: 2 },
      { probability: 0.5, value: 2 },
      { probability: 0.75, value: 4 },
    ]))
  })

  it('reports all equally frequent modes', () => {
    const summary = run([1, 1, 2, 2, 3]).descriptiveSummaries?.[0]

    expect(summary?.mode).toEqual([1, 2])
  })

  it('calculates percentiles using Type 7 and accepts configurable percentiles', () => {
    const result = run([1, 2, 2, 4, 7], '10, 90')
    const summary = result.descriptiveSummaries?.[0]

    expect(summary?.quantiles?.map(({ probability }) => probability)).toEqual([
      0.1, 0.25, 0.5, 0.75, 0.9,
    ])
    expect(summary?.quantiles?.find(({ probability }) => probability === 0.1)?.value).toBeCloseTo(1.4, 12)
    expect(summary?.quantiles?.find(({ probability }) => probability === 0.9)?.value).toBeCloseTo(5.8, 12)
    expect(result.tables?.[0].rows).toContainEqual({
      section: 'Position',
      statistic: 'Percentile 10%',
      value: 1.4,
    })
    expect(parseDescriptivePercentiles('95, 5, 25')).toEqual([5, 25, 95])
    expect(parseDescriptivePercentiles('5, 5')).toBeNull()
    expect(parseDescriptivePercentiles('-1, 50')).toBeNull()
  })

  it('returns independently verified adjusted skewness and unbiased excess kurtosis', () => {
    const summary = run([1, 2, 2, 4, 7]).descriptiveSummaries?.[0]

    expect(summary?.skewness).toBeCloseTo(1.2639100390556417, 12)
    expect(summary?.kurtosis).toBeCloseTo(1.098799630655586, 12)
  })

  it('reports valid, missing, and excluded observation counts', () => {
    const result = run([1, null, 'NA', 3])
    const summary = result.descriptiveSummaries?.[0]

    expect(summary).toMatchObject({ n: 2, missingCount: 2, excludedCount: 2, mean: 2, variance: 2 })
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'missing-observations-excluded' }),
    ]))
  })

  it('treats numeric NaN as missing and rejects non-finite numeric values', () => {
    const result = run([1, Number.NaN, 3])

    expect(result.descriptiveSummaries?.[0]).toMatchObject({ n: 2, missingCount: 1, excludedCount: 1 })
    expect(() => run([1, Number.POSITIVE_INFINITY])).toThrow(AnalysisInputError)
  })

  it('rejects invalid numeric values and incompatible variable types through shared validation', () => {
    expect(() => run([1, 'not a number', 3])).toThrow(AnalysisInputError)
    expect(() => analysisRegistry.execute(DESCRIPTIVE_STATISTICS_ID, {
      dataset: createDataset([1, 2], 'category'),
      variables: { value: ['score'] },
    })).toThrow(AnalysisInputError)
  })

  it('rejects malformed or out-of-range percentiles during registry validation', () => {
    expect(() => run([1, 2, 3], '5, 5')).toThrow(AnalysisInputError)
    expect(() => run([1, 2, 3], '5, 101')).toThrow(AnalysisInputError)
  })

  it('rejects empty datasets instead of returning success-shaped statistics', () => {
    expect(() => run([])).toThrow(AnalysisInputError)
    expect(() => calculateDescriptiveStatistics([], 'score')).toThrow(RangeError)
  })

  it('reports undefined statistics for constant columns without emitting NaN', () => {
    const result = run([4, 4, 4, 4])
    const summary = result.descriptiveSummaries?.[0]

    expect(summary).toMatchObject({ variance: 0, standardDeviation: 0, mode: 4 })
    expect(summary?.skewness).toBeUndefined()
    expect(summary?.kurtosis).toBeUndefined()
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'shape-statistics-undefined' }),
    ]))
    expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity/)
  })

  it('reports small-sample limitations and undefined mode explicitly', () => {
    const result = run([8])
    const summary = result.descriptiveSummaries?.[0]

    expect(summary?.variance).toBeUndefined()
    expect(summary?.standardDeviation).toBeUndefined()
    expect(summary?.mode).toBeNull()
    expect(result.warnings?.map(({ code }) => code)).toEqual(expect.arrayContaining([
      'sample-dispersion-undefined',
      'skewness-undefined',
      'kurtosis-undefined',
      'mode-undefined',
    ]))
  })

  it('keeps table values aligned with the machine-readable summary', () => {
    const result = run([1, 2, 2, 4, 7])
    const summary = result.descriptiveSummaries?.[0]
    const rows = result.tables?.[0].rows ?? []
    const valueFor = (statistic: string) => rows.find((row) => row.statistic === statistic)?.value

    expect(valueFor('Mean')).toBe(summary?.mean)
    expect(valueFor('Median')).toBe(summary?.median)
    expect(valueFor('Sample variance')).toBe(summary?.variance)
    expect(valueFor('Q1')).toBe(summary?.quantiles?.find(({ probability }) => probability === 0.25)?.value)
    expect(valueFor('Valid observations')).toBe(summary?.n)
  })

  it('handles a large dataset without changing the calculation contract', () => {
    const values = Array.from({ length: 100_000 }, (_, index) => index)
    const summary = run(values, '25, 50, 75').descriptiveSummaries?.[0]

    expect(summary).toMatchObject({
      n: 100_000,
      mean: 49_999.5,
      median: 49_999.5,
      minimum: 0,
      maximum: 99_999,
    })
    expect(summary?.quantiles).toEqual(expect.arrayContaining([
      { probability: 0.25, value: 24_999.75 },
      { probability: 0.75, value: 74_999.25 },
    ]))
  })
})
