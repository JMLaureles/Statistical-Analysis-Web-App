import { analysisRegistry } from './registry'
import {
  collectGroupValues,
  summarizeGroups,
  validateGroupInput,
  validatePairedInput,
} from './groupComparison'
import { averageRanks } from './ranks'
import {
  chiSquareDistributionSurvivalPValue,
  twoSidedStandardNormalPValue,
} from './distributions'
import { createAnalysisValidationResult } from './validation'
import type {
  AnalysisComputationContext,
  AnalysisDefinition,
  AnalysisDescriptiveSummary,
  AnalysisInput,
  AnalysisIssue,
  AnalysisResult,
  AnalysisResultTable,
  AnalysisValidationResult,
} from './types'

export const NONPARAMETRIC_GROUP_COMPARISON_IDS = {
  mannWhitney: 'group-comparison.mann-whitney',
  wilcoxon: 'group-comparison.wilcoxon-signed-rank',
  kruskalWallis: 'group-comparison.kruskal-wallis',
} as const

const postHocAlpha = 0.05
const exactMannWhitneyMaximumTotal = 30
const exactWilcoxonMaximumNonzero = 20

type NonparametricMethod = keyof typeof NONPARAMETRIC_GROUP_COMPARISON_IDS
type GroupValues = { label: string; values: readonly number[] }

interface RankGroupSummary {
  label: string
  n: number
  mean: number
  standardDeviation: number
  rankSum: number
  averageRank: number
}

export interface NonparametricCalculation {
  method: NonparametricMethod
  sampleSize: number
  testStatistic: number
  pValue: number
  degreesOfFreedom?: number
  pValueMethod: string
  groupSummaries?: readonly RankGroupSummary[]
  pairedSummary?: {
    matchedPairs: number
    nonzeroPairs: number
    positiveDifferences: number
    negativeDifferences: number
    zeroDifferences: number
    positiveRankSum: number
    negativeRankSum: number
    averageAbsoluteRank: number
  }
  effectSize: { name: string; value: number; interpretation: string }
  tieCorrection?: number
  tieCorrectionLabel?: string
  postHocComparisons?: readonly DunnComparison[]
  warnings: readonly AnalysisIssue[]
}

interface DunnComparison {
  firstGroup: string
  secondGroup: string
  meanRankDifference: number
  zStatistic: number
  pValue: number
  adjustedPValue: number
}

function sum(values: readonly number[]): number {
  let total = 0
  let correction = 0
  for (const value of values) {
    const adjusted = value - correction
    const next = total + adjusted
    correction = (next - total) - adjusted
    total = next
  }
  return total
}

function warning(code: string, message: string): AnalysisIssue {
  return { code, message, severity: 'warning' }
}

function tieSum(groupSizes: readonly number[]): number {
  return sum(groupSizes.map((size) => size ** 3 - size))
}

function countCombinations(total: number, selected: number): bigint {
  const count = Math.min(selected, total - selected)
  let result = 1n
  for (let index = 1; index <= count; index += 1) {
    result = (result * BigInt(total - count + index)) / BigInt(index)
  }
  return result
}

function mannWhitneyExactTwoSidedPValue(
  firstSize: number,
  secondSize: number,
  firstU: number,
): number {
  const total = firstSize + secondSize
  const minimumSelected = Math.min(firstSize, secondSize)
  const rankSumDistribution: Map<number, bigint>[] = Array.from(
    { length: minimumSelected + 1 },
    () => new Map<number, bigint>(),
  )
  rankSumDistribution[0].set(0, 1n)

  for (let rank = 1; rank <= total; rank += 1) {
    for (let selected = Math.min(rank, minimumSelected); selected >= 1; selected -= 1) {
      const previous = rankSumDistribution[selected - 1]
      const current = rankSumDistribution[selected]
      for (const [rankSum, ways] of previous) {
        const nextRankSum = rankSum + rank
        current.set(nextRankSum, (current.get(nextRankSum) ?? 0n) + ways)
      }
    }
  }

  const observedLowerU = Math.min(firstU, firstSize * secondSize - firstU)
  const rankSumOffset = minimumSelected * (minimumSelected + 1) / 2
  const lowerRankSum = observedLowerU + rankSumOffset
  let lowerTail = 0n
  for (const [rankSum, ways] of rankSumDistribution[minimumSelected]) {
    if (rankSum <= lowerRankSum) lowerTail += ways
  }
  const totalWays = countCombinations(total, minimumSelected)
  return Math.min(1, 2 * Number(lowerTail) / Number(totalWays))
}

function calculateMannWhitney(groups: readonly GroupValues[]): NonparametricCalculation {
  if (groups.length !== 2 || groups.some(({ values }) => values.length < 2)) {
    throw new RangeError('Mann–Whitney U requires exactly two groups with at least two observations each.')
  }
  const [first, second] = groups
  const pooled = [...first.values, ...second.values]
  if (pooled.some((value) => !Number.isFinite(value))) {
    throw new RangeError('Mann–Whitney U accepts only finite numeric observations.')
  }

  const ranked = averageRanks(pooled)
  const firstRankSum = sum(ranked.ranks.slice(0, first.values.length))
  const secondRankSum = sum(ranked.ranks.slice(first.values.length))
  const firstU = firstRankSum - first.values.length * (first.values.length + 1) / 2
  const secondU = secondRankSum - second.values.length * (second.values.length + 1) / 2
  const totalSize = pooled.length
  const tieAdjustment = tieSum(ranked.tieGroupSizes)
  const tieCorrection = 1 - tieAdjustment / (totalSize ** 3 - totalSize)
  const variance = first.values.length * second.values.length / 12
    * ((totalSize + 1) - tieAdjustment / (totalSize * (totalSize - 1)))
  if (variance <= 0 || !Number.isFinite(variance)) {
    throw new RangeError('Mann–Whitney U is undefined because the tie-corrected rank variance is zero.')
  }

  const exactSupported = !ranked.hasTies && totalSize <= exactMannWhitneyMaximumTotal
  let pValue: number
  let pValueMethod: string
  if (exactSupported) {
    pValue = mannWhitneyExactTwoSidedPValue(first.values.length, second.values.length, firstU)
    pValueMethod = 'Exact conditional permutation distribution (untied ranks; total n ≤ 30)'
  } else {
    const meanU = first.values.length * second.values.length / 2
    const correctedDistance = Math.max(0, Math.abs(firstU - meanU) - 0.5)
    pValue = twoSidedStandardNormalPValue(correctedDistance / Math.sqrt(variance))
    pValueMethod = 'Two-sided normal approximation with continuity and tie corrections'
  }
  const rankGroupSummaries = summarizeGroups(groups).summaries.map((summary, index) => {
    const groupRankSum = index === 0 ? firstRankSum : secondRankSum
    return {
      label: summary.label,
      n: summary.n,
      mean: summary.mean,
      standardDeviation: summary.standardDeviation,
      rankSum: groupRankSum,
      averageRank: groupRankSum / summary.n,
    }
  })

  return {
    method: 'mannWhitney',
    sampleSize: totalSize,
    testStatistic: Math.min(firstU, secondU),
    pValue,
    pValueMethod,
    groupSummaries: rankGroupSummaries,
    effectSize: {
      name: 'Rank-biserial correlation',
      value: (firstU - secondU) / (first.values.length * second.values.length),
      interpretation: 'Positive values indicate that observations in the first group tend to rank higher than observations in the second group; this is a probability-of-superiority effect, not a standardized mean difference.',
    },
    tieCorrection,
    tieCorrectionLabel: 'Mann–Whitney tie-correction factor',
    warnings: [
      warning(
        'mann-whitney-distribution-shape',
        'Mann–Whitney tests stochastic ordering; a median-shift interpretation is appropriate only when the group distributions have comparable shapes.',
      ),
      ...(!exactSupported
        ? [warning(
          'mann-whitney-normal-approximation',
          'The p-value uses a normal approximation because ties are present or the total sample exceeds the exact-method limit.',
        )]
        : []),
      ...(!exactSupported && groups.some(({ values }) => values.length < 5)
        ? [warning(
          'mann-whitney-small-sample-approximation',
          'The tie-corrected normal approximation may be inaccurate with a group smaller than five observations.',
        )]
        : []),
    ],
  }
}

function signedRankExactTwoSidedPValue(
  ranks: readonly number[],
  positiveRankSum: number,
): number {
  const integerRanks = ranks.map((rank) => Math.round(rank))
  const maximumRankSum = integerRanks.reduce((total, rank) => total + rank, 0)
  const subsetCounts = new Array<bigint>(maximumRankSum + 1).fill(0n)
  subsetCounts[0] = 1n
  let observedRanks = 0
  for (const rank of integerRanks) {
    for (let rankSum = observedRanks; rankSum >= 0; rankSum -= 1) {
      if (subsetCounts[rankSum] > 0n) subsetCounts[rankSum + rank] += subsetCounts[rankSum]
    }
    observedRanks += rank
  }

  const lowerThreshold = Math.min(positiveRankSum, maximumRankSum - positiveRankSum)
  let lowerTail = 0n
  for (let rankSum = 0; rankSum <= lowerThreshold; rankSum += 1) {
    lowerTail += subsetCounts[rankSum]
  }
  const totalSignAssignments = 1n << BigInt(integerRanks.length)
  return Math.min(1, 2 * Number(lowerTail) / Number(totalSignAssignments))
}

function calculateWilcoxon(
  firstValues: readonly number[],
  secondValues: readonly number[],
): NonparametricCalculation {
  if (firstValues.length !== secondValues.length || firstValues.length < 2) {
    throw new RangeError('Wilcoxon signed-rank requires at least two equally sized matched measurements.')
  }
  const differences = new Array<number>(firstValues.length)
  for (let index = 0; index < firstValues.length; index += 1) {
    if (!Number.isFinite(firstValues[index]) || !Number.isFinite(secondValues[index])) {
      throw new RangeError('Wilcoxon signed-rank accepts only finite matched measurements.')
    }
    const difference = firstValues[index] - secondValues[index]
    if (!Number.isFinite(difference)) {
      throw new RangeError('A paired difference is outside the representable JavaScript number range.')
    }
    differences[index] = difference
  }

  const nonzeroDifferences = differences.filter((difference) => difference !== 0)
  if (nonzeroDifferences.length < 2) {
    throw new RangeError(nonzeroDifferences.length === 0
      ? 'Wilcoxon signed-rank is undefined because all matched differences are zero.'
      : 'Wilcoxon signed-rank requires at least two nonzero matched differences.')
  }
  const ranked = averageRanks(nonzeroDifferences.map(Math.abs))
  const positiveRankSum = sum(ranked.ranks.filter((_, index) => nonzeroDifferences[index] > 0))
  const negativeRankSum = sum(ranked.ranks.filter((_, index) => nonzeroDifferences[index] < 0))
  const nonzeroCount = nonzeroDifferences.length
  const totalRankSum = positiveRankSum + negativeRankSum
  const varianceWithoutTies = nonzeroCount * (nonzeroCount + 1) * (2 * nonzeroCount + 1) / 24
  const variance = sum(ranked.ranks.map((rank) => rank * rank)) / 4
  const tieAdjustment = tieSum(ranked.tieGroupSizes)
  const zeroDifferences = differences.length - nonzeroCount
  const exactSupported = zeroDifferences === 0
    && !ranked.hasTies
    && nonzeroCount <= exactWilcoxonMaximumNonzero
  let pValue: number
  let pValueMethod: string
  if (exactSupported) {
    pValue = signedRankExactTwoSidedPValue(ranked.ranks, positiveRankSum)
    pValueMethod = 'Exact sign-permutation distribution (zero-free, untied absolute differences; n ≤ 20)'
  } else {
    const centeredDistance = Math.max(0, Math.abs(positiveRankSum - totalRankSum / 2) - 0.5)
    pValue = twoSidedStandardNormalPValue(centeredDistance / Math.sqrt(variance))
    pValueMethod = 'Two-sided normal approximation with continuity correction and midrank tie variance'
  }
  const warnings = [
    warning(
      'wilcoxon-zero-convention',
      'The Wilcox convention is used: zero differences are excluded before ranking and do not contribute to either signed-rank sum.',
    ),
    ...(!exactSupported
      ? [warning(
        'wilcoxon-normal-approximation',
        'The p-value uses the normal approximation because zero differences, ties in absolute differences, or a nonzero sample above the exact-method limit are present.',
      )]
      : []),
    ...(!exactSupported && nonzeroCount < 10
      ? [warning(
        'wilcoxon-small-sample-approximation',
        'The normal approximation may be inaccurate with fewer than ten nonzero pairs.',
      )]
      : []),
  ]

  return {
    method: 'wilcoxon',
    sampleSize: differences.length,
    testStatistic: Math.min(positiveRankSum, negativeRankSum),
    pValue,
    pValueMethod,
    pairedSummary: {
      matchedPairs: differences.length,
      nonzeroPairs: nonzeroCount,
      positiveDifferences: nonzeroDifferences.filter((difference) => difference > 0).length,
      negativeDifferences: nonzeroDifferences.filter((difference) => difference < 0).length,
      zeroDifferences,
      positiveRankSum,
      negativeRankSum,
      averageAbsoluteRank: totalRankSum / nonzeroCount,
    },
    effectSize: {
      name: 'Matched-pairs rank-biserial correlation',
      value: (positiveRankSum - negativeRankSum) / totalRankSum,
      interpretation: 'Difference between positive and negative signed-rank sums divided by their total; positive values indicate that the first measurement tends to exceed the second.',
    },
    tieCorrection: variance,
    tieCorrectionLabel: 'Signed-rank variance after midrank tie correction',
    warnings: [
      ...warnings,
      ...(ranked.hasTies
        ? [warning(
          'wilcoxon-tied-absolute-differences',
            `Repeated absolute differences use average ranks; the variance is ${formatVarianceCorrection(variance, varianceWithoutTies, tieAdjustment)} after tie correction.`,
        )]
        : []),
    ],
  }
}

function formatVarianceCorrection(variance: number, varianceWithoutTies: number, tieAdjustment: number): string {
  return `${variance} (untied variance ${varianceWithoutTies}, tie adjustment ${tieAdjustment})`
}

function calculateDunnComparisons(
  summaries: readonly RankGroupSummary[],
  sampleSize: number,
  tieCorrection: number,
): DunnComparison[] {
  const rawComparisons: DunnComparison[] = []
  for (let firstIndex = 0; firstIndex < summaries.length; firstIndex += 1) {
    const first = summaries[firstIndex]
    for (let secondIndex = firstIndex + 1; secondIndex < summaries.length; secondIndex += 1) {
      const second = summaries[secondIndex]
      const variance = sampleSize * (sampleSize + 1) / 12
        * tieCorrection
        * (1 / first.n + 1 / second.n)
      if (variance <= 0 || !Number.isFinite(variance)) {
        throw new RangeError('Dunn post-hoc inference is undefined because the tie-corrected rank variance is zero.')
      }
      const meanRankDifference = first.averageRank - second.averageRank
      const zStatistic = meanRankDifference / Math.sqrt(variance)
      rawComparisons.push({
        firstGroup: first.label,
        secondGroup: second.label,
        meanRankDifference,
        zStatistic,
        pValue: twoSidedStandardNormalPValue(zStatistic),
        adjustedPValue: 1,
      })
    }
  }

  const ordered = rawComparisons
    .map((comparison, index) => ({ comparison, index }))
    .sort((left, right) => left.comparison.pValue - right.comparison.pValue || left.index - right.index)
  let previousAdjusted = 0
  const adjusted = new Array<DunnComparison>(rawComparisons.length)
  for (let index = 0; index < ordered.length; index += 1) {
    const { comparison, index: originalIndex } = ordered[index]
    const adjustedPValue = Math.min(1, Math.max(
      previousAdjusted,
      comparison.pValue * (ordered.length - index),
    ))
    previousAdjusted = adjustedPValue
    adjusted[originalIndex] = { ...comparison, adjustedPValue }
  }
  return adjusted
}

function calculateKruskalWallisGroups(groups: readonly GroupValues[]): NonparametricCalculation {
  if (groups.length < 3 || groups.some(({ values }) => values.length < 2)) {
    throw new RangeError('Kruskal–Wallis requires at least three groups with two or more observations each.')
  }
  const pooled = groups.flatMap(({ values }) => values)
  if (pooled.some((value) => !Number.isFinite(value))) {
    throw new RangeError('Kruskal–Wallis accepts only finite numeric observations.')
  }
  const ranked = averageRanks(pooled)
  const totalSize = pooled.length
  const tieCorrection = 1 - tieSum(ranked.tieGroupSizes) / (totalSize ** 3 - totalSize)
  if (tieCorrection <= 0 || !Number.isFinite(tieCorrection)) {
    throw new RangeError('Kruskal–Wallis is undefined because all observations are tied.')
  }

  let groupStart = 0
  const groupSummaries = summarizeGroups(groups).summaries.map((summary) => {
    const groupRankSum = sum(ranked.ranks.slice(groupStart, groupStart + summary.n))
    groupStart += summary.n
    return {
      label: summary.label,
      n: summary.n,
      mean: summary.mean,
      standardDeviation: summary.standardDeviation,
      rankSum: groupRankSum,
      averageRank: groupRankSum / summary.n,
    }
  })
  const uncorrectedStatistic = 12 / (totalSize * (totalSize + 1))
    * sum(groupSummaries.map((group) => group.rankSum ** 2 / group.n))
    - 3 * (totalSize + 1)
  const statistic = Math.max(0, uncorrectedStatistic / tieCorrection)
  const degreesOfFreedom = groups.length - 1
  const pValue = chiSquareDistributionSurvivalPValue(statistic, degreesOfFreedom)
  const effectSize = (statistic - groups.length + 1) / (totalSize - groups.length)
  const warnings = [
    warning(
      'kruskal-wallis-distribution-shape',
      'Kruskal–Wallis detects differences in rank distributions; it does not universally test medians unless group distribution shapes are comparable.',
    ),
    ...(ranked.hasTies
      ? [warning('kruskal-wallis-tied-ranks', 'Ties were corrected using the pooled midrank tie factor.')]
      : []),
    ...(groups.some(({ values }) => values.length < 5)
      ? [warning(
        'kruskal-wallis-small-sample-approximation',
        'The chi-square reference p-value is asymptotic and may be inaccurate because at least one group has fewer than five observations.',
      )]
      : []),
  ]
  const postHocComparisons = pValue < postHocAlpha
    ? calculateDunnComparisons(groupSummaries, totalSize, tieCorrection)
    : undefined

  return {
    method: 'kruskalWallis',
    sampleSize: totalSize,
    testStatistic: statistic,
    pValue,
    degreesOfFreedom,
    pValueMethod: 'Asymptotic chi-square approximation with k − 1 degrees of freedom',
    groupSummaries,
    effectSize: {
      name: 'Epsilon-squared (H-adjusted)',
      value: effectSize,
      interpretation: '(H − k + 1)/(N − k), using the tie-corrected H statistic. This sample estimator may be negative and is a descriptive effect estimate, not a proof of causal group effects.',
    },
    tieCorrection,
    tieCorrectionLabel: 'Kruskal–Wallis pooled tie-correction factor',
    postHocComparisons,
    warnings,
  }
}

function makeGroupTable(summaries: readonly RankGroupSummary[]): AnalysisResultTable {
  return {
    columns: [
      { key: 'group', label: 'Group' },
      { key: 'n', label: 'n' },
      { key: 'mean', label: 'Mean' },
      { key: 'standardDeviation', label: 'Sample SD' },
      { key: 'rankSum', label: 'Rank sum' },
      { key: 'averageRank', label: 'Average rank' },
    ],
    rows: summaries.map((summary) => ({
      group: summary.label,
      n: summary.n,
      mean: summary.mean,
      standardDeviation: summary.standardDeviation,
      rankSum: summary.rankSum,
      averageRank: summary.averageRank,
    })),
  }
}

function makeWilcoxonTable(summary: NonparametricCalculation['pairedSummary']): AnalysisResultTable {
  if (!summary) throw new RangeError('Wilcoxon results require a paired rank summary.')
  return {
    columns: [
      { key: 'matchedPairs', label: 'Matched pairs' },
      { key: 'nonzeroPairs', label: 'Nonzero pairs ranked' },
      { key: 'positiveDifferences', label: 'Positive differences' },
      { key: 'negativeDifferences', label: 'Negative differences' },
      { key: 'zeroDifferences', label: 'Zero differences excluded' },
      { key: 'positiveRankSum', label: 'Positive rank sum (W+)' },
      { key: 'negativeRankSum', label: 'Negative rank sum (W−)' },
      { key: 'averageAbsoluteRank', label: 'Average absolute rank' },
    ],
    rows: [summary],
  }
}

function makeDunnTable(comparisons: readonly DunnComparison[] | undefined): AnalysisResultTable | undefined {
  if (!comparisons) return undefined
  return {
    columns: [
      { key: 'comparison', label: 'Comparison' },
      { key: 'meanRankDifference', label: 'Mean-rank difference' },
      { key: 'zStatistic', label: 'z' },
      { key: 'pValue', label: 'Raw p-value' },
      { key: 'adjustedPValue', label: 'Holm-adjusted p-value' },
    ],
    rows: comparisons.map((comparison) => ({
      comparison: `${comparison.firstGroup} − ${comparison.secondGroup}`,
      meanRankDifference: comparison.meanRankDifference,
      zStatistic: comparison.zStatistic,
      pValue: comparison.pValue,
      adjustedPValue: comparison.adjustedPValue,
    })),
  }
}

function summariesForResult(
  groups: readonly GroupValues[],
  summaries: readonly RankGroupSummary[],
  variable: string,
): AnalysisDescriptiveSummary[] {
  return summaries.map((summary, index) => {
    let minimum = Number.POSITIVE_INFINITY
    let maximum = Number.NEGATIVE_INFINITY
    for (const value of groups[index].values) {
      minimum = Math.min(minimum, value)
      maximum = Math.max(maximum, value)
    }
    return {
      variable: `${variable} (${summary.label})`,
      n: summary.n,
      mean: summary.mean,
      standardDeviation: summary.standardDeviation,
      minimum,
      maximum,
    }
  })
}

function computeNonparametricAnalysis(
  method: NonparametricMethod,
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  let calculation: NonparametricCalculation
  let variable: string
  let summaryLabel: string
  let groups: GroupValues[] | undefined

  if (method === 'wilcoxon') {
    const firstName = input.variables.first?.[0]
    const secondName = input.variables.second?.[0]
    if (!firstName || !secondName) throw new Error('Wilcoxon signed-rank requires two measurement variables.')
    const firstValues = context.completeCaseRowIndices.map((rowIndex) => input.dataset.rows[rowIndex][firstName] as number)
    const secondValues = context.completeCaseRowIndices.map((rowIndex) => input.dataset.rows[rowIndex][secondName] as number)
    calculation = calculateWilcoxon(firstValues, secondValues)
    variable = `${firstName} − ${secondName}`
    summaryLabel = `Wilcoxon signed-rank comparison of ${firstName} and ${secondName}`
  } else {
    const responseName = input.variables.value?.[0]
    const groupName = input.variables.group?.[0]
    if (!responseName || !groupName) throw new Error('Nonparametric group comparison requires a numeric outcome and grouping variable.')
    groups = collectGroupValues(input, context.completeCaseRowIndices, responseName, groupName)
    calculation = method === 'mannWhitney'
      ? calculateMannWhitney(groups)
      : calculateKruskalWallisGroups(groups)
    variable = responseName
    summaryLabel = `${getMethodName(method)} for ${responseName} by ${groupName}`
  }

  const rankSummaries = calculation.groupSummaries
  const dunnTable = makeDunnTable(calculation.postHocComparisons)
  const tables = method === 'wilcoxon'
    ? [makeWilcoxonTable(calculation.pairedSummary)]
    : rankSummaries
      ? [makeGroupTable(rankSummaries), ...(dunnTable ? [dunnTable] : [])]
      : []
  const estimates = [
    ...(method === 'mannWhitney' && rankSummaries
      ? [
        { id: 'u-first', label: `U (${rankSummaries[0].label})`, value: rankSummaries[0].rankSum - rankSummaries[0].n * (rankSummaries[0].n + 1) / 2 },
        { id: 'u-second', label: `U (${rankSummaries[1].label})`, value: rankSummaries[1].rankSum - rankSummaries[1].n * (rankSummaries[1].n + 1) / 2 },
      ]
      : []),
    ...(calculation.pairedSummary
      ? [
        { id: 'positive-rank-sum', label: 'Positive rank sum (W+)', value: calculation.pairedSummary.positiveRankSum },
        { id: 'negative-rank-sum', label: 'Negative rank sum (W−)', value: calculation.pairedSummary.negativeRankSum },
      ]
      : []),
    ...(calculation.tieCorrection === undefined
      ? []
      : [{ id: 'tie-correction', label: calculation.tieCorrectionLabel ?? 'Tie correction', value: calculation.tieCorrection }]),
  ]
  const isKruskalWallis = method === 'kruskalWallis'
  const postHocStatus = isKruskalWallis
    ? calculation.postHocComparisons
      ? 'Dunn test with Holm adjustment'
      : 'not run; omnibus p-value is not below 0.05'
    : 'not applicable'
  const assumptionChecks = method === 'wilcoxon'
    ? [
      { id: 'paired-observations', label: 'Matched observations', status: 'not-tested' as const, detail: 'Measurements are matched by dataset row identity; the study design must justify pairing.' },
      { id: 'symmetric-differences', label: 'Symmetry of paired differences', status: 'not-tested' as const, detail: 'A location-shift interpretation of signed-rank inference relies on a reasonably symmetric difference distribution; this was not tested.' },
    ]
    : [
      { id: 'independence', label: 'Independent observations', status: 'not-tested' as const, detail: 'Independence depends on study design and was not tested.' },
      { id: 'distribution-shapes', label: 'Comparable distribution shapes', status: 'not-tested' as const, detail: 'Rank tests compare rank distributions; they do not universally test medians when group shapes differ.' },
    ]

  return {
    schemaVersion: 1,
    analysisId: NONPARAMETRIC_GROUP_COMPARISON_IDS[method],
    summary: `${summaryLabel}; ${calculation.sampleSize} complete observation(s).`,
    estimates,
    testStatistic: {
      name: method === 'mannWhitney'
        ? 'Mann–Whitney U (minimum of U₁ and U₂)'
        : method === 'wilcoxon'
          ? 'Wilcoxon W (minimum signed-rank sum)'
          : 'Kruskal–Wallis H',
      value: calculation.testStatistic,
      pValue: calculation.pValue,
      pValueKind: 'raw',
      ...(calculation.degreesOfFreedom === undefined ? {} : { degreesOfFreedom: calculation.degreesOfFreedom }),
    },
    effectSizes: [calculation.effectSize],
    sampleSizes: method === 'wilcoxon'
      ? [{ group: 'Matched pairs', n: calculation.sampleSize }]
      : calculation.groupSummaries?.map(({ label, n }) => ({ group: label, n })),
    descriptiveSummaries: method === 'wilcoxon'
      ? undefined
      : groups && rankSummaries
        ? summariesForResult(groups, rankSummaries, variable)
        : undefined,
    tables,
    assumptionChecks,
    warnings: calculation.warnings,
    metadata: {
      method,
      pValueMethod: calculation.pValueMethod,
      tieCorrection: calculation.tieCorrection ?? null,
      tieCorrectionDefinition: calculation.tieCorrectionLabel ?? '',
      zeroDifferenceConvention: method === 'wilcoxon' ? 'Wilcox: exclude zero differences before ranking' : '',
      missingObservations: context.missingObservationCount,
      postHocMethod: postHocStatus,
      postHocPValueMethod: calculation.postHocComparisons
        ? 'Two-sided normal approximation with Holm step-down adjustment'
        : null,
      postHocAlpha: isKruskalWallis ? postHocAlpha : null,
      effectSizeDefinition: calculation.effectSize.interpretation,
      includesCausalityClaim: false,
    },
  }
}

function getMethodName(method: NonparametricMethod): string {
  switch (method) {
    case 'mannWhitney': return 'Mann–Whitney U test'
    case 'wilcoxon': return 'Wilcoxon signed-rank test'
    case 'kruskalWallis': return 'Kruskal–Wallis test'
  }
}

function createDefinition(
  method: NonparametricMethod,
  variableRequirements: AnalysisDefinition['variableRequirements'],
  requiredVariableCount: number,
  minimumSampleSize: number,
  validateInput: NonNullable<AnalysisDefinition['validateInput']>,
): AnalysisDefinition {
  return {
    id: NONPARAMETRIC_GROUP_COMPARISON_IDS[method],
    name: getMethodName(method),
    description: method === 'mannWhitney'
      ? 'Compare rank distributions for exactly two independent groups.'
      : method === 'wilcoxon'
        ? 'Compare two matched measurements using signed ranks of row-matched differences.'
        : 'Compare rank distributions across three or more independent groups; significant results can be followed by Dunn tests with Holm adjustment.',
    category: 'group-comparison',
    requiredVariableCount,
    minimumSampleSize,
    variableRequirements,
    validateInput,
    compute: (input, context) => computeNonparametricAnalysis(method, input, context),
    resultSchema: {
      sections: ['summary', 'estimates', 'testStatistic', 'effectSizes', 'sampleSizes', 'descriptiveSummaries', 'tables', 'assumptionChecks', 'warnings', 'metadata'],
    },
    visualizations: ['table', 'box-plot'],
  }
}

const groupedRequirements: AnalysisDefinition['variableRequirements'] = [
  { key: 'value', label: 'Numeric outcome', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
  { key: 'group', label: 'Categorical grouping variable', acceptedTypes: ['category', 'text'], minCount: 1, maxCount: 1 },
]

function validateGroups(minimumGroupCount: number, maximumGroupCount?: number): NonNullable<AnalysisDefinition['validateInput']> {
  return (input, _definition, baseValidation) => validateGroupInput(
    input,
    baseValidation,
    minimumGroupCount,
    maximumGroupCount,
  )
}

function validateWilcoxonInput(
  input: AnalysisInput,
  _definition: AnalysisDefinition,
  baseValidation?: AnalysisValidationResult,
): AnalysisValidationResult {
  const pairedValidation = validatePairedInput(input, baseValidation, 'Wilcoxon signed-rank test')
  if (!pairedValidation.valid) return pairedValidation
  const firstName = input.variables.first?.[0]
  const secondName = input.variables.second?.[0]
  if (!firstName || !secondName) return pairedValidation

  const errors: AnalysisIssue[] = []
  let nonzeroPairs = 0
  for (const rowIndex of baseValidation?.completeCaseRowIndices ?? []) {
    const difference = input.dataset.rows[rowIndex][firstName] as number
      - (input.dataset.rows[rowIndex][secondName] as number)
    if (!Number.isFinite(difference)) {
      errors.push({
        code: 'non-finite-paired-difference',
        message: `The matched difference at row ${rowIndex + 1} is outside the representable numeric range.`,
        severity: 'error',
        rowIndex,
      })
    } else if (difference !== 0) {
      nonzeroPairs += 1
    }
  }
  if (nonzeroPairs < 2 && errors.length === 0) {
    errors.push({
      code: 'insufficient-nonzero-pairs',
      message: nonzeroPairs === 0
        ? 'Wilcoxon signed-rank is undefined because all matched differences are zero.'
        : 'Wilcoxon signed-rank requires at least two nonzero matched differences.',
      severity: 'error',
      field: 'variables',
    })
  }
  return createAnalysisValidationResult(errors, baseValidation?.warnings, {
    completeCaseRowIndices: baseValidation?.completeCaseRowIndices,
    missingObservationCount: baseValidation?.missingObservationCount,
  })
}

export const mannWhitneyAnalysis = analysisRegistry.get(NONPARAMETRIC_GROUP_COMPARISON_IDS.mannWhitney)
  ?? analysisRegistry.register(createDefinition(
    'mannWhitney',
    groupedRequirements,
    2,
    4,
    validateGroups(2, 2),
  ))

export const wilcoxonSignedRankAnalysis = analysisRegistry.get(NONPARAMETRIC_GROUP_COMPARISON_IDS.wilcoxon)
  ?? analysisRegistry.register(createDefinition(
    'wilcoxon',
    [
      { key: 'first', label: 'First measurement', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
      { key: 'second', label: 'Second measurement', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
    ],
    2,
    2,
    validateWilcoxonInput,
  ))

export const kruskalWallisAnalysis = analysisRegistry.get(NONPARAMETRIC_GROUP_COMPARISON_IDS.kruskalWallis)
  ?? analysisRegistry.register(createDefinition(
    'kruskalWallis',
    groupedRequirements,
    2,
    6,
    validateGroups(3),
  ))

export function calculateMannWhitneyU(
  firstValues: readonly number[],
  secondValues: readonly number[],
  groupLabels: readonly [string, string] = ['Group 1', 'Group 2'],
): NonparametricCalculation {
  return calculateMannWhitney([
    { label: groupLabels[0], values: firstValues },
    { label: groupLabels[1], values: secondValues },
  ])
}

export function calculateWilcoxonSignedRank(
  firstValues: readonly number[],
  secondValues: readonly number[],
): NonparametricCalculation {
  return calculateWilcoxon(firstValues, secondValues)
}

export function calculateKruskalWallis(
  groups: readonly GroupValues[],
): NonparametricCalculation {
  return calculateKruskalWallisGroups(groups)
}
