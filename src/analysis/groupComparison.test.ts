import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError, analysisRegistry } from './index'
import {
  calculateIndependentSamplesTTest,
  calculateOneWayGroupComparison,
  calculatePairedSamplesTTest,
  GROUP_COMPARISON_IDS,
} from './index'
import {
  studentizedRangeCDF,
  studentizedRangeCriticalValue,
  studentizedRangeSurvivalPValue,
} from './distributions'

function createGroupedDataset(groups: readonly { label: string; values: readonly unknown[] }[]): Dataset {
  const rows = groups.flatMap(({ label, values }) => values.map((value) => ({ score: value, group: label })))
  return {
    name: 'group-comparison fixture',
    rows,
    variables: [
      { name: 'score', type: 'number', missing: rows.filter(({ score }) => score === null).length, unique: new Set(rows.map(({ score }) => String(score))).size },
      { name: 'group', type: 'category', missing: rows.filter(({ group }) => group === null).length, unique: new Set(rows.map(({ group }) => String(group))).size },
    ],
    sourceRowNumbers: rows.map((_, index) => index + 1),
  }
}

function executeGrouped(
  analysisId: string,
  groups: readonly { label: string; values: readonly unknown[] }[],
) {
  return analysisRegistry.execute(analysisId, {
    dataset: createGroupedDataset(groups),
    variables: { value: ['score'], group: ['group'] },
  })
}

describe('group comparison analyses', () => {
  it('matches SciPy pooled and Welch independent-samples t-test references', () => {
    const first = [2, 3, 5, 4, 6]
    const second = [8, 7, 9, 10, 6]
    const pooled = calculateIndependentSamplesTTest(first, second, true)
    const welch = calculateIndependentSamplesTTest([1, 2, 3, 4], [3, 5, 7, 8, 9, 10], false)

    expect(pooled.testStatistic).toBeCloseTo(-4, 12)
    expect(pooled.pValue).toBeCloseTo(0.003949772803445323, 12)
    expect(pooled.degreesOfFreedom).toBe(8)
    expect(pooled.meanDifference).toBe(-4)
    expect(pooled.pooledStandardDeviation).toBeCloseTo(1.58113883008419, 12)
    expect(pooled.confidenceInterval?.lower).toBeCloseTo(-6.306004135204166, 11)
    expect(pooled.confidenceInterval?.upper).toBeCloseTo(-1.6939958647958342, 11)
    expect(pooled.effectSize?.value).toBeCloseTo(-2.5298221281347035, 12)

    expect(welch.testStatistic).toBeCloseTo(-3.614486980061245, 12)
    expect(welch.pValue).toBeCloseTo(0.007400456029597607, 12)
    expect(welch.degreesOfFreedom).toBeCloseTo(7.632817556039301, 12)
    expect(welch.confidenceInterval?.lower).toBeCloseTo(-7.395170384616146, 10)
    expect(welch.confidenceInterval?.upper).toBeCloseTo(-1.6048296153838537, 10)
    expect(welch.effectSize?.name).toBe("Cohen's d_av")
    expect(welch.effectSize?.value).toBeCloseTo(-2.1871132954031287, 12)
  })

  it('matches SciPy paired t-test and dz reference while retaining row pairing', () => {
    const result = calculatePairedSamplesTTest(
      [10, 12, 9, 11, 15, 12],
      [8, 11, 10, 7, 13, 10],
    )

    expect(result.testStatistic).toBeCloseTo(2.5, 12)
    expect(result.pValue).toBeCloseTo(0.0544900993423762, 12)
    expect(result.degreesOfFreedom).toBe(5)
    expect(result.meanDifference).toBeCloseTo(1.6666666666666667, 12)
    expect(result.pairedDifferenceStandardDeviation).toBeCloseTo(1.632993161855452, 12)
    expect(result.confidenceInterval?.lower).toBeCloseTo(-0.04705455709087625, 10)
    expect(result.confidenceInterval?.upper).toBeCloseTo(3.3803878904242097, 10)
    expect(result.effectSize?.value).toBeCloseTo(1.0206207261596576, 12)
  })

  it('matches SciPy one-way ANOVA sums of squares, effect sizes, and Tukey-Kramer results', () => {
    const groups = [
      { label: 'A', values: [4, 5, 6, 5] },
      { label: 'B', values: [7, 8, 9, 10] },
      { label: 'C', values: [10, 12, 11, 13] },
    ]
    const calculation = calculateOneWayGroupComparison(groups)
    const result = executeGrouped(GROUP_COMPARISON_IDS.oneWayAnova, groups)
    const postHoc = result.tables?.[2]?.rows[0]

    expect(calculation.testStatistic).toBeCloseTo(31.75, 12)
    expect(calculation.pValue).toBeCloseTo(8.367009515768813e-5, 12)
    expect(calculation.degreesOfFreedom).toEqual({ numerator: 2, denominator: 9 })
    expect(calculation.sumsOfSquares?.between).toBeCloseTo(84.66666666666666, 11)
    expect(calculation.sumsOfSquares?.within).toBeCloseTo(12, 12)
    expect(calculation.sumsOfSquares?.total).toBeCloseTo(96.66666666666667, 11)
    expect(calculation.effectSize?.value).toBeCloseTo(0.8758620689655171, 12)
    expect(result.estimates?.find(({ id }) => id === 'total-sum-of-squares')?.value).toBeCloseTo(96.66666666666667, 11)
    expect(result.tables?.[2]?.columns.map(({ key }) => key)).toEqual([
      'comparison',
      'meanDifference',
      'adjustedPValue',
      'lower',
      'upper',
    ])
    expect(postHoc?.adjustedPValue).toBeCloseTo(0.0051731889354528215, 7)
    expect(postHoc?.lower).toBeCloseTo(-5.77966304, 6)
    expect(postHoc?.upper).toBeCloseTo(-1.22033696, 6)
    expect(result.metadata?.postHocMethod).toBe('Tukey-Kramer studentized-range adjustment')
  })

  it('matches SciPy Welch ANOVA and Games-Howell references for unequal variances', () => {
    const groups = [
      { label: 'A', values: [5, 6, 7, 8] },
      { label: 'B', values: [10, 12, 14, 16, 18, 20] },
      { label: 'C', values: [20, 22, 24, 28, 30] },
    ]
    const calculation = calculateOneWayGroupComparison(groups, false)
    const result = executeGrouped(GROUP_COMPARISON_IDS.welchAnova, groups)
    const postHoc = result.tables?.[2]?.rows[0]

    expect(calculation.testStatistic).toBeCloseTo(46.91716776022911, 10)
    expect(calculation.pValue).toBeCloseTo(7.636265529649533e-5, 10)
    expect(calculation.degreesOfFreedom).toMatchObject({
      numerator: 2,
      denominator: expect.closeTo(7.166233691185695, 10),
    })
    expect(calculation.effectSize?.value).toBeCloseTo(0.929047591047046, 10)
    expect(postHoc?.adjustedPValue).toBeCloseTo(0.003992872527805558, 6)
    expect(postHoc?.lower).toBeCloseTo(-13.457734853778831, 5)
    expect(postHoc?.upper).toBeCloseTo(-3.542265146221169, 5)
    expect(result.metadata?.postHocMethod).toBe('Games-Howell studentized-range adjustment')
  })

  it('matches published studentized-range reference values and bounds the CDF', () => {
    const critical = studentizedRangeCriticalValue(0.95, 3, 9)

    expect(critical).toBeCloseTo(3.94849220345751, 4)
    expect(studentizedRangeCDF(critical, 3, 9)).toBeCloseTo(0.95, 10)
    expect(studentizedRangeSurvivalPValue(3.5, 3, 9)).toBeGreaterThan(0)
    expect(studentizedRangeSurvivalPValue(3.5, 3, 9)).toBeLessThan(1)
  })

  it('registers all five analyses and applies exact group-count and minimum-size rules', () => {
    expect(analysisRegistry.get(GROUP_COMPARISON_IDS.independentT)?.category).toBe('group-comparison')
    expect(() => executeGrouped(GROUP_COMPARISON_IDS.independentT, [{ label: 'A', values: [1, 2, 3, 4] }]))
      .toThrow(AnalysisInputError)
    expect(() => executeGrouped(GROUP_COMPARISON_IDS.independentT, [
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4] },
    ])).toThrow(/at least two/)
    expect(() => executeGrouped(GROUP_COMPARISON_IDS.oneWayAnova, [
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4, 5, 6] },
    ])).toThrow(/at least 3 observed groups/)
  })

  it('uses shared complete-case handling and rejects invalid numeric and categorical values', () => {
    const incomplete = createGroupedDataset([
      { label: 'A', values: [1, 2, null] },
      { label: 'B', values: [4, 5, 6] },
    ])
    const result = analysisRegistry.execute(GROUP_COMPARISON_IDS.independentT, {
      dataset: incomplete,
      variables: { value: ['score'], group: ['group'] },
    })
    expect(result.sampleSizes?.map(({ n }) => n)).toEqual([2, 3])
    expect(result.metadata?.missingObservations).toBe(1)
    expect(result.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)

    const invalidNumber = createGroupedDataset([
      { label: 'A', values: [1, 'bad', 3] },
      { label: 'B', values: [4, 5, 6] },
    ])
    expect(() => analysisRegistry.execute(GROUP_COMPARISON_IDS.independentT, {
      dataset: invalidNumber,
      variables: { value: ['score'], group: ['group'] },
    })).toThrow(AnalysisInputError)
    expect(() => calculateIndependentSamplesTTest([1, Number.NaN], [2, 3])).toThrow(RangeError)
  })

  it('accepts text-typed columns as categorical grouping variables', () => {
    const dataset = createGroupedDataset([
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4, 5, 6] },
    ])
    const groupVariable = dataset.variables.find(({ name }) => name === 'group')
    if (!groupVariable) throw new Error('The group fixture variable is missing.')
    groupVariable.type = 'text'

    const result = analysisRegistry.execute(GROUP_COMPARISON_IDS.independentT, {
      dataset,
      variables: { value: ['score'], group: ['group'] },
    })

    expect(result.sampleSizes?.map(({ group }) => group)).toEqual(['A', 'B'])
  })

  it('requires numeric variables, paired distinct columns, and nonconstant outcomes where inference needs variation', () => {
    const dataset = createGroupedDataset([
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4, 5, 6] },
    ])
    expect(() => analysisRegistry.execute(GROUP_COMPARISON_IDS.independentT, {
      dataset,
      variables: { value: ['group'], group: ['group'] },
    })).toThrow(AnalysisInputError)
    expect(() => calculatePairedSamplesTTest([1, 2, 3], [2, 3])).toThrow(RangeError)
    expect(() => calculatePairedSamplesTTest([1, 2, 3], [0, 1, 2])).toThrow(/all matched differences are identical/)
    expect(() => calculateOneWayGroupComparison([
      { label: 'A', values: [2, 2] },
      { label: 'B', values: [2, 2] },
      { label: 'C', values: [2, 2] },
    ])).toThrow(/outcome is constant/)
  })

  it('pairs measurements by dataset row and excludes incomplete pairs', () => {
    const dataset: Dataset = {
      name: 'paired row identity',
      variables: [
        { name: 'before', type: 'number', missing: 1, unique: 4 },
        { name: 'after', type: 'number', missing: 1, unique: 4 },
      ],
      rows: [
        { before: 10, after: 8 },
        { before: 12, after: null },
        { before: null, after: 10 },
        { before: 11, after: 7 },
        { before: 15, after: 13 },
        { before: 12, after: 10 },
      ],
      sourceRowNumbers: [1, 2, 3, 4, 5, 6],
    }
    const result = analysisRegistry.execute(GROUP_COMPARISON_IDS.pairedT, {
      dataset,
      variables: { first: ['before'], second: ['after'] },
    })

    expect(result.sampleSizes).toEqual([{ group: 'Matched pairs', n: 4 }])
    expect(result.estimates?.find(({ id }) => id === 'mean-difference')?.value).toBeCloseTo(2.5, 12)
    expect(result.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)
    expect(result.warnings?.some(({ code }) => code === 'paired-row-matching')).toBe(true)
  })

  it('handles large samples without duplicating dataset rows or running irrelevant post-hoc tests', () => {
    const size = 30_000
    const valuesByGroup = [0, 0, 0].map((offset) => Array.from(
      { length: size },
      (_, index) => offset + (index % 2 === 0 ? -1 : 1),
    ))
    const result = calculateOneWayGroupComparison(valuesByGroup.map((values, index) => ({
      label: `G${index}`,
      values,
    })))

    expect(result.sampleSize).toBe(size * 3)
    expect(result.groupSummaries.map(({ n }) => n)).toEqual([size, size, size])
    expect(result.postHocComparisons).toBeUndefined()
    expect(result.pValue).toBeGreaterThan(0.99)
  })
})
