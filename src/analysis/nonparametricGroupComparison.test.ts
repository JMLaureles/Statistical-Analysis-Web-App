import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError, analysisRegistry } from './index'
import {
  calculateKruskalWallis,
  calculateMannWhitneyU,
  calculateWilcoxonSignedRank,
  NONPARAMETRIC_GROUP_COMPARISON_IDS,
} from './index'

function createGroupedDataset(groups: readonly { label: string; values: readonly unknown[] }[]): Dataset {
  const rows = groups.flatMap(({ label, values }) => values.map((value) => ({ score: value, group: label })))
  return {
    name: 'nonparametric fixture',
    rows,
    variables: [
      { name: 'score', type: 'number', missing: rows.filter(({ score }) => score === null).length, unique: new Set(rows.map(({ score }) => String(score))).size },
      { name: 'group', type: 'category', missing: 0, unique: new Set(rows.map(({ group }) => group)).size },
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

describe('nonparametric group comparisons', () => {
  it('matches SciPy exact Mann–Whitney inference for untied small samples', () => {
    const calculation = calculateMannWhitneyU([1, 2, 3], [4, 5, 6], ['Low', 'High'])
    const unequalSizes = calculateMannWhitneyU([1, 2], [3, 4, 5, 6])

    expect(calculation.testStatistic).toBe(0)
    expect(calculation.pValue).toBeCloseTo(0.1, 14)
    expect(calculation.pValueMethod).toContain('Exact conditional permutation')
    expect(calculation.groupSummaries?.map(({ rankSum, averageRank }) => [rankSum, averageRank])).toEqual([
      [6, 2],
      [15, 5],
    ])
    expect(calculation.effectSize.value).toBe(-1)
    expect(unequalSizes.testStatistic).toBe(0)
    expect(unequalSizes.pValue).toBeCloseTo(0.13333333333333333, 14)
  })

  it('matches SciPy tied-rank Mann–Whitney p-values and tie correction', () => {
    const result = calculateMannWhitneyU([1, 2, 2, 4], [2, 3, 5])

    expect(result.testStatistic).toBe(3)
    expect(result.pValue).toBeCloseTo(0.3590120537864294, 12)
    expect(result.pValueMethod).toContain('continuity and tie corrections')
    expect(result.tieCorrection).toBeCloseTo(0.9285714285714286, 14)
    expect(result.groupSummaries?.map(({ rankSum }) => rankSum)).toEqual([13, 15])
    expect(result.effectSize.value).toBe(-0.5)
  })

  it('uses the corrected normal approximation for larger untied Mann–Whitney samples', () => {
    const first = Array.from({ length: 20 }, (_, index) => index + 1)
    const second = Array.from({ length: 20 }, (_, index) => index + 30)
    const result = calculateMannWhitneyU(first, second)

    expect(result.testStatistic).toBe(0)
    expect(result.pValue).toBeCloseTo(6.795615128173358e-8, 14)
    expect(result.pValueMethod).toContain('normal approximation')
  })

  it('matches SciPy exact Wilcoxon inference and reports Wilcox zero handling', () => {
    const result = calculateWilcoxonSignedRank([1, 2, 3, 4], [0, 0, 0, 0])
    const mixedSigns = calculateWilcoxonSignedRank([1, -2, 3, -4], [0, 0, 0, 0])

    expect(result.testStatistic).toBe(0)
    expect(result.pValue).toBeCloseTo(0.125, 14)
    expect(result.pValueMethod).toContain('Exact sign-permutation')
    expect(result.pairedSummary).toMatchObject({
      matchedPairs: 4,
      nonzeroPairs: 4,
      positiveDifferences: 4,
      negativeDifferences: 0,
      zeroDifferences: 0,
      positiveRankSum: 10,
      negativeRankSum: 0,
    })
    expect(result.effectSize.value).toBe(1)
    expect(mixedSigns.testStatistic).toBe(4)
    expect(mixedSigns.pValue).toBeCloseTo(0.875, 14)
  })

  it('matches SciPy Wilcoxon normal inference with repeated absolute differences and zeros', () => {
    const result = calculateWilcoxonSignedRank([1, -2, 3, 0, -3, 5], [0, 0, 0, 0, 0, 0])

    expect(result.testStatistic).toBeCloseTo(5.5, 14)
    expect(result.pValue).toBeCloseTo(0.6844698210251553, 12)
    expect(result.pValueMethod).toContain('normal approximation')
    expect(result.pairedSummary).toMatchObject({
      matchedPairs: 6,
      nonzeroPairs: 5,
      positiveDifferences: 3,
      negativeDifferences: 2,
      zeroDifferences: 1,
      positiveRankSum: 9.5,
      negativeRankSum: 5.5,
    })
    expect(result.tieCorrection).toBeCloseTo(13.625, 14)
    expect(result.warnings.some(({ code }) => code === 'wilcoxon-zero-convention')).toBe(true)
    expect(result.warnings.some(({ code }) => code === 'wilcoxon-tied-absolute-differences')).toBe(true)
  })

  it('rejects all-zero differences and insufficient nonzero pairs', () => {
    expect(() => calculateWilcoxonSignedRank([1, 2, 3], [1, 2, 3])).toThrow(/all matched differences are zero/)
    expect(() => calculateWilcoxonSignedRank([1, 2], [1, 1])).toThrow(/at least two nonzero/)
    const withZero = calculateWilcoxonSignedRank([1, 2, 0], [0, 0, 0])
    expect(withZero.pValueMethod).not.toContain('Exact sign-permutation')
    const dataset: Dataset = {
      name: 'all-zero paired data',
      variables: [
        { name: 'first', type: 'number', missing: 0, unique: 2 },
        { name: 'second', type: 'number', missing: 0, unique: 2 },
      ],
      rows: [{ first: 1, second: 1 }, { first: 2, second: 2 }],
      sourceRowNumbers: [1, 2],
    }
    expect(() => analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.wilcoxon, {
      dataset,
      variables: { first: ['first'], second: ['second'] },
    })).toThrow(AnalysisInputError)
    const oneNonzeroPairDataset: Dataset = {
      ...dataset,
      rows: [{ first: 1, second: 2 }, { first: 3, second: 3 }],
    }
    expect(() => analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.wilcoxon, {
      dataset: oneNonzeroPairDataset,
      variables: { first: ['first'], second: ['second'] },
    })).toThrow(/at least two nonzero/)
  })

  it('matches SciPy Kruskal–Wallis and Dunn-Holm references on untied groups', () => {
    const groups = [
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4, 5, 6] },
      { label: 'C', values: [7, 8, 9] },
    ]
    const calculation = calculateKruskalWallis(groups)
    const result = executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis, groups)
    const comparisons = result.tables?.[1]?.rows

    expect(calculation.testStatistic).toBeCloseTo(7.2, 12)
    expect(calculation.pValue).toBeCloseTo(0.02732372244729252, 12)
    expect(calculation.degreesOfFreedom).toBe(2)
    expect(calculation.tieCorrection).toBe(1)
    expect(calculation.effectSize.value).toBeCloseTo(0.8666666666666667, 12)
    expect(calculation.groupSummaries?.map(({ rankSum, averageRank }) => [rankSum, averageRank])).toEqual([
      [6, 2],
      [15, 5],
      [24, 8],
    ])
    expect(comparisons?.[0]?.pValue).toBeCloseTo(0.17971249487899976, 12)
    expect(comparisons?.[0]?.adjustedPValue).toBeCloseTo(0.3594249897579995, 12)
    expect(comparisons?.[1]?.pValue).toBeCloseTo(0.007290358091535638, 12)
    expect(comparisons?.[1]?.adjustedPValue).toBeCloseTo(0.021871074274606914, 12)
    expect(result.metadata?.postHocMethod).toBe('Dunn test with Holm adjustment')
  })

  it('applies the Kruskal–Wallis tie correction to H and Dunn pairwise comparisons', () => {
    const groups = [
      { label: 'A', values: [1, 2, 2, 3] },
      { label: 'B', values: [2, 3, 4, 4] },
      { label: 'C', values: [5, 5, 6, 7] },
    ]
    const result = executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis, groups)

    expect(result.testStatistic?.value).toBeCloseTo(8.762544802867387, 11)
    expect(result.testStatistic?.pValue).toBeCloseTo(0.012509431471820022, 11)
    expect(result.metadata?.tieCorrection).toBeCloseTo(0.9755244755244755, 14)
    expect(result.tables?.[1]?.rows[1]?.pValue).toBeCloseTo(0.0034029879367013776, 11)
    expect(result.tables?.[1]?.rows[1]?.adjustedPValue).toBeCloseTo(0.010208963810104133, 11)
  })

  it('matches unequal-size Kruskal–Wallis and Dunn-Holm reference values', () => {
    const groups = [
      { label: 'A', values: [1, 2] },
      { label: 'B', values: [2, 3, 4] },
      { label: 'C', values: [4, 5, 6, 6] },
    ]
    const result = executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis, groups)

    expect(result.testStatistic?.value).toBeCloseTo(6.384615384615386, 12)
    expect(result.testStatistic?.pValue).toBeCloseTo(0.04107696847416891, 12)
    expect(result.metadata?.tieCorrection).toBeCloseTo(0.975, 14)
    expect(result.tables?.[1]?.rows[1]?.pValue).toBeCloseTo(0.016309171877754967, 12)
    expect(result.tables?.[1]?.rows[1]?.adjustedPValue).toBeCloseTo(0.048927515633264904, 12)
  })

  it('does not run Dunn comparisons when the omnibus result is not significant', () => {
    const result = executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis, [
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [1, 2, 3] },
      { label: 'C', values: [1, 2, 3] },
    ])

    expect(result.testStatistic?.pValue).toBeGreaterThan(0.05)
    expect(result.tables).toHaveLength(1)
    expect(result.metadata?.postHocMethod).toContain('not run')
  })

  it('reuses shared complete-case, numeric and text-group validation', () => {
    const incomplete = createGroupedDataset([
      { label: 'A', values: [1, 2, null] },
      { label: 'B', values: [4, 5, 6] },
    ])
    const result = analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney, {
      dataset: incomplete,
      variables: { value: ['score'], group: ['group'] },
    })
    expect(result.sampleSizes?.map(({ n }) => n)).toEqual([2, 3])
    expect(result.metadata?.missingObservations).toBe(1)

    const textGroup = createGroupedDataset([
      { label: 'A', values: [1, 2, 3] },
      { label: 'B', values: [4, 5, 6] },
    ])
    const groupVariable = textGroup.variables.find(({ name }) => name === 'group')
    if (!groupVariable) throw new Error('The group fixture variable is missing.')
    groupVariable.type = 'text'
    expect(() => analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney, {
      dataset: textGroup,
      variables: { value: ['score'], group: ['group'] },
    })).not.toThrow()

    const invalidNumber = createGroupedDataset([
      { label: 'A', values: [1, 'invalid', 3] },
      { label: 'B', values: [4, 5, 6] },
    ])
    expect(() => analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney, {
      dataset: invalidNumber,
      variables: { value: ['score'], group: ['group'] },
    })).toThrow(AnalysisInputError)
  })

  it('rejects insufficient groups and constant pooled ranks', () => {
    expect(() => executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney, [
      { label: 'A', values: [1, 2, 3] },
    ])).toThrow(AnalysisInputError)
    expect(() => executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis, [
      { label: 'A', values: [1, 2] },
      { label: 'B', values: [3, 4] },
    ])).toThrow(AnalysisInputError)
    expect(() => calculateMannWhitneyU([1, 1], [1, 1])).toThrow(/tie-corrected rank variance is zero/)
    expect(() => calculateKruskalWallis([
      { label: 'A', values: [1, 1] },
      { label: 'B', values: [1, 1] },
      { label: 'C', values: [1, 1] },
    ])).toThrow(/all observations are tied/)
    expect(() => executeGrouped(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney, []))
      .toThrow(AnalysisInputError)
  })

  it('matches pairs by dataset row and excludes incomplete rows', () => {
    const dataset: Dataset = {
      name: 'row-matched signed-rank data',
      variables: [
        { name: 'before', type: 'number', missing: 1, unique: 4 },
        { name: 'after', type: 'number', missing: 1, unique: 4 },
      ],
      rows: [
        { before: 10, after: 9 },
        { before: 100, after: 0 },
        { before: null, after: 100 },
        { before: 30, after: null },
        { before: 40, after: 44 },
      ],
      sourceRowNumbers: [1, 2, 3, 4, 5],
    }
    const result = analysisRegistry.execute(NONPARAMETRIC_GROUP_COMPARISON_IDS.wilcoxon, {
      dataset,
      variables: { first: ['before'], second: ['after'] },
    })

    expect(result.sampleSizes).toEqual([{ group: 'Matched pairs', n: 3 }])
    expect(result.tables?.[0]?.rows[0]).toMatchObject({
      matchedPairs: 3,
      nonzeroPairs: 3,
      positiveDifferences: 2,
      negativeDifferences: 1,
      zeroDifferences: 0,
      positiveRankSum: 4,
      negativeRankSum: 2,
    })
    expect(result.warnings?.some(({ code }) => code === 'missing-observations-excluded')).toBe(true)
  })

  it('handles large samples without running unnecessary post-hoc tests', () => {
    const size = 10_000
    const groups = [0, 1, 2].map((group) => ({
      label: `G${group + 1}`,
      values: Array.from({ length: size }, (_, index) => index % 1000),
    }))
    const result = calculateKruskalWallis(groups)

    expect(result.sampleSize).toBe(size * 3)
    expect(result.pValue).toBeGreaterThan(0.99)
    expect(result.postHocComparisons).toBeUndefined()
  })
})
