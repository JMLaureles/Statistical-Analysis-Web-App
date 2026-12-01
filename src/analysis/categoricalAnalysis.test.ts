import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError, analysisRegistry } from './index'
import {
  calculateChiSquareGoodnessOfFit,
  calculateChiSquareIndependence,
  calculateFisherExact2x2,
  CATEGORICAL_ANALYSIS_IDS,
} from './index'

function createDataset(rows: Record<string, unknown>[], variableTypes: Record<string, 'number' | 'category' | 'text'>): Dataset {
  return {
    name: 'categorical fixture',
    rows,
    variables: Object.entries(variableTypes).map(([name, type]) => ({
      name,
      type,
      missing: rows.filter((row) => row[name] == null).length,
      unique: new Set(rows.map((row) => String(row[name]))).size,
    })),
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

describe('categorical statistical analyses', () => {
  it('matches a known goodness-of-fit statistic, p-value, and Cohen w', () => {
    const result = calculateChiSquareGoodnessOfFit([
      { label: 'A', observed: 18, expectedProbability: 1 / 3 },
      { label: 'B', observed: 22, expectedProbability: 1 / 3 },
      { label: 'C', observed: 20, expectedProbability: 1 / 3 },
    ])

    expect(result.sampleSize).toBe(60)
    expect(result.statistic).toBeCloseTo(0.4, 14)
    expect(result.degreesOfFreedom).toBe(2)
    expect(result.pValue).toBeCloseTo(0.8187307530779818, 14)
    expect(result.effectSize).toBeCloseTo(Math.sqrt(0.4 / 60), 14)
    expect(result.rows.map(({ expected }) => expected)).toEqual([20, 20, 20])
  })

  it('uses equal proportions only when explicitly selected and includes an unobserved expected category', () => {
    const dataset = createDataset(
      [{ group: 'A' }, { group: 'A' }, { group: 'B' }],
      { group: 'text' },
    )
    const result = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: 'A\nB\nC', equalProportions: true },
    })

    expect(result.tables?.[0].rows[2]).toMatchObject({ category: 'C', observed: 0, expected: 1 })
    expect(result.testStatistic?.degreesOfFreedom).toBe(2)
  })

  it('retains a zero-count expected category and removes zero-probability categories from the degrees of freedom', () => {
    const result = calculateChiSquareGoodnessOfFit([
      { label: 'A', observed: 5, expectedProbability: 0.5 },
      { label: 'B', observed: 5, expectedProbability: 0.5 },
      { label: 'Not expected', observed: 0, expectedProbability: 0 },
    ])

    expect(result.rows[2]).toMatchObject({ label: 'Not expected', expected: 0, standardizedResidual: null })
    expect(result.excludedZeroExpectedCategories).toEqual(['Not expected'])
    expect(result.degreesOfFreedom).toBe(1)
  })

  it('rejects invalid goodness-of-fit probabilities and positive counts at zero expectation', () => {
    expect(() => calculateChiSquareGoodnessOfFit([
      { label: 'A', observed: 1, expectedProbability: 0.2 },
      { label: 'B', observed: 1, expectedProbability: 0.2 },
    ])).toThrow(/sum to 1/)
    expect(() => calculateChiSquareGoodnessOfFit([
      { label: 'A', observed: 1, expectedProbability: 0 },
      { label: 'B', observed: 1, expectedProbability: 1 },
    ])).toThrow(/zero expected probability/)
  })

  it('matches known chi-square independence results and reports expected counts and Pearson residuals', () => {
    const result = calculateChiSquareIndependence([
      [10, 20],
      [30, 40],
    ])

    expect(result.sampleSize).toBe(100)
    expect(result.statistic).toBeCloseTo(0.7936507936507936, 14)
    expect(result.degreesOfFreedom).toBe(1)
    expect(result.pValue).toBeCloseTo(0.37299848361348686, 13)
    expect(result.effectSizeName).toBe('Phi coefficient')
    expect(result.effectSize).toBeCloseTo(Math.sqrt(0.7936507936507936 / 100), 14)
    expect(result.expected).toEqual([[12, 18], [28, 42]])
    expect(result.standardizedResiduals[0][0]).toBeCloseTo(-2 / Math.sqrt(12), 14)
  })

  it('matches a larger contingency reference and uses Cramér V outside 2×2 tables', () => {
    const result = calculateChiSquareIndependence([
      [10, 20],
      [30, 40],
      [5, 15],
    ])

    expect(result.statistic).toBeCloseTo(2.4126984126984126, 14)
    expect(result.degreesOfFreedom).toBe(2)
    expect(result.pValue).toBeCloseTo(0.2992879258153926, 13)
    expect(result.expected).toEqual([[11.25, 18.75], [26.25, 43.75], [7.5, 12.5]])
    expect(result.effectSizeName).toBe("Cramér's V")
  })

  it('keeps zero-margin categories in matrices but excludes them from df, and rejects degenerate active tables', () => {
    const withEmptyMargin = calculateChiSquareIndependence([
      [10, 10],
      [10, 10],
      [0, 0],
    ])
    expect(withEmptyMargin.degreesOfFreedom).toBe(1)
    expect(withEmptyMargin.expected[2]).toEqual([0, 0])
    expect(withEmptyMargin.standardizedResiduals[2]).toEqual([null, null])
    expect(() => calculateChiSquareIndependence([[0, 0], [1, 4]])).toThrow(/positive row margins/)
  })

  it('matches SciPy probability-ordering Fisher exact inference and zero-cell odds ratios', () => {
    const reference = calculateFisherExact2x2([[1, 9], [11, 3]])
    const zeroOdds = calculateFisherExact2x2([[0, 5], [10, 0]])
    const infiniteOdds = calculateFisherExact2x2([[2, 0], [0, 2]])

    expect(reference.oddsRatio).toBeCloseTo(3 / 99, 14)
    expect(reference.pValue).toBeCloseTo(0.0027594561852200836, 13)
    expect(zeroOdds.oddsRatio).toBe(0)
    expect(zeroOdds.pValue).toBeCloseTo(0.000333000333000333, 13)
    expect(infiniteOdds.oddsRatio).toBeNull()
    expect(infiniteOdds.oddsRatioLabel).toContain('+Infinity')
    expect(() => calculateFisherExact2x2([[0, 5], [0, 10]])).toThrow(/positive row and column margins/)
  })

  it('matches Fisher exact inference for large counts without probability underflow', () => {
    const result = calculateFisherExact2x2([[10000, 20000], [30000, 40000]])

    expect(result.oddsRatio).toBeCloseTo(2 / 3, 12)
    expect(result.pValue / 6.926875748277696e-177).toBeCloseTo(1, 10)
    expect(result.probabilityUnderflow).toBe(false)
  })

  it('discloses a Fisher p-value below double precision rather than returning a misleading finite value', () => {
    const result = calculateFisherExact2x2([[0, 1000], [1000, 0]])
    expect(result.pValue).toBe(0)
    expect(result.probabilityUnderflow).toBe(true)
  })

  it('integrates explicit expected proportions and complete-case categorical validation', () => {
    const dataset = createDataset([
      { choice: 'A' },
      { choice: 'A' },
      { choice: 'B' },
      { choice: null },
    ], { choice: 'text' })
    const result = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['choice'] },
      parameters: { expectedDistribution: 'A = 0.5\nB = 0.25\nC = 0.25' },
    })

    expect(result.sampleSizes?.[0].n).toBe(3)
    expect(result.tables?.[0].rows).toEqual([
      expect.objectContaining({ category: 'A', observed: 2, expected: 1.5 }),
      expect.objectContaining({ category: 'B', observed: 1, expected: 0.75 }),
      expect.objectContaining({ category: 'C', observed: 0, expected: 0.75 }),
    ])
    expect(result.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)
  })

  it('requires explicit equal-proportion selection and rejects omitted observed categories', () => {
    const dataset = createDataset([{ group: 'A' }, { group: 'B' }], { group: 'text' })
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: 'A = 0.5\nB = 0.5' },
    })).not.toThrow()

    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: 'A = 1' },
    })).toThrow(AnalysisInputError)
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: 'A = 0.5\n A = 0.5' },
    })).toThrow(AnalysisInputError)
  })

  it('normalizes equivalent categorical labels and retains zero-margin levels from incomplete rows', () => {
    const mixedLabels = createDataset(
      [{ group: 1 }, { group: '1' }, { group: 2 }],
      { group: 'category' },
    )
    const goodnessOfFit = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset: mixedLabels,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: '1 = 0.5\n2 = 0.5' },
    })
    const withIncompleteLevel = createDataset([
      { first: 'A', second: 'x' },
      { first: 'A', second: 'y' },
      { first: 'B', second: 'x' },
      { first: 'B', second: 'y' },
      { first: 'C', second: null },
    ], { first: 'category', second: 'category' })
    const independence = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.independence, {
      dataset: withIncompleteLevel,
      variables: { rows: ['first'], columns: ['second'] },
    })

    expect(goodnessOfFit.tables?.[0].rows[0]).toMatchObject({ category: '1', observed: 2 })
    expect(independence.tables?.[0].rows[2]).toMatchObject({ rowCategory: 'C', 'category-0': 0, 'category-1': 0 })
    expect(independence.warnings?.some(({ code }) => code === 'zero-margin-categories')).toBe(true)
    expect(independence.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)
  })

  it('requires an explicitly categorical column for numeric-coded categories', () => {
    const dataset = createDataset([{ group: 1 }, { group: 2 }], { group: 'number' })
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: '1 = 0.5\n2 = 0.5' },
    })).toThrow(AnalysisInputError)

    dataset.variables[0].type = 'category'
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: '1 = 0.5\n2 = 0.5' },
    })).not.toThrow()
  })

  it('reports the expected-frequency diagnostics and matches the Fisher result through the registry', () => {
    const rows = [
      ...Array.from({ length: 10 }, () => ({ treatment: 'yes', outcome: 'yes' })),
      ...Array.from({ length: 20 }, () => ({ treatment: 'yes', outcome: 'no' })),
      ...Array.from({ length: 30 }, () => ({ treatment: 'no', outcome: 'yes' })),
      ...Array.from({ length: 40 }, () => ({ treatment: 'no', outcome: 'no' })),
    ]
    const dataset = createDataset(rows, { treatment: 'category', outcome: 'category' })
    const chiSquare = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.independence, {
      dataset,
      variables: { rows: ['treatment'], columns: ['outcome'] },
    })
    const fisherDataset = createDataset(
      [{ group: 'A', result: 'yes' }, { group: 'A', result: 'yes' }, { group: 'B', result: 'no' }, { group: 'B', result: 'no' }],
      { group: 'category', result: 'category' },
    )
    const fisher = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.fisherExact, {
      dataset: fisherDataset,
      variables: { rows: ['group'], columns: ['result'] },
    })

    expect(chiSquare.testStatistic?.value).toBeCloseTo(0.7936507936507936, 14)
    expect(chiSquare.estimates?.find(({ id }) => id === 'minimum-expected-frequency')?.value).toBe(12)
    expect(chiSquare.tables?.[0].rows[0]).toMatchObject({ 'category-0': 10, 'category-1': 20, rowTotal: 30 })
    expect(fisher.testStatistic?.pValue).toBeCloseTo(1 / 3, 14)
    expect(fisher.metadata?.oddsRatioHandling).toContain('+Infinity')
  })

  it('warns for sparse expected frequencies without merging categories or changing methods', () => {
    const rows = [
      { group: 'A', response: 'yes' },
      { group: 'B', response: 'no' },
      ...Array.from({ length: 50 }, () => ({ group: 'C', response: 'yes' })),
      ...Array.from({ length: 50 }, () => ({ group: 'C', response: 'no' })),
    ]
    const dataset = createDataset(rows, { group: 'category', response: 'category' })
    const result = analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.independence, {
      dataset,
      variables: { rows: ['group'], columns: ['response'] },
    })

    expect(result.estimates?.find(({ id }) => id === 'cells-below-five')?.value).toBe(4)
    expect(result.warnings?.some(({ code }) => code === 'sparse-expected-frequencies')).toBe(true)
    expect(result.tables?.[0].rows).toHaveLength(3)
  })

  it('rejects invalid categorical values, degenerate tables, and non-2×2 Fisher inputs', () => {
    const invalidDataset = createDataset([{ group: 'A' }, { group: Infinity }], { group: 'category' })
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.goodnessOfFit, {
      dataset: invalidDataset,
      variables: { category: ['group'] },
      parameters: { expectedDistribution: 'A = 0.5\nInfinity = 0.5' },
    })).toThrow(AnalysisInputError)

    const degenerateDataset = createDataset([{ first: 'A', second: 'x' }, { first: 'A', second: 'y' }], {
      first: 'category',
      second: 'category',
    })
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.independence, {
      dataset: degenerateDataset,
      variables: { rows: ['first'], columns: ['second'] },
    })).toThrow(AnalysisInputError)
    expect(() => analysisRegistry.execute(CATEGORICAL_ANALYSIS_IDS.fisherExact, {
      dataset: createDataset([
        { first: 'A', second: 'x' },
        { first: 'B', second: 'y' },
        { first: 'C', second: 'x' },
      ], { first: 'category', second: 'category' }),
      variables: { rows: ['first'], columns: ['second'] },
    })).toThrow(AnalysisInputError)
  })
})
