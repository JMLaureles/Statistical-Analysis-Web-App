import { analysisRegistry } from './registry'
import {
  fDistributionSurvivalPValue,
  studentTCriticalValue,
  studentizedRangeCriticalValue,
  studentizedRangeSurvivalPValue,
  twoSidedStudentTPValue,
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

export const GROUP_COMPARISON_IDS = {
  independentT: 'group-comparison.independent-t',
  welchT: 'group-comparison.welch-t',
  pairedT: 'group-comparison.paired-t',
  oneWayAnova: 'group-comparison.one-way-anova',
  welchAnova: 'group-comparison.welch-anova',
} as const

export type GroupComparisonMethod = keyof typeof GROUP_COMPARISON_IDS
export const GROUP_COMPARISON_CONFIDENCE_LEVEL = 0.95
const postHocAlpha = 0.05

export interface GroupSummary {
  label: string
  n: number
  mean: number
  standardDeviation: number
  scaledMean: number
  scaledVariance: number
}

export interface GroupComparisonCalculation {
  method: GroupComparisonMethod
  sampleSize: number
  groupSummaries: readonly GroupSummary[]
  testStatistic: number | null
  testStatisticLimit?: 'positive-infinity'
  pValue: number
  degreesOfFreedom: number | { numerator: number; denominator: number }
  meanDifference?: number
  pairedDifferenceStandardDeviation?: number
  pooledStandardDeviation?: number
  confidenceInterval?: { lower: number; upper: number; level: number }
  effectSize?: { name: string; value: number; interpretation: string }
  sumsOfSquares?: { between: number; within: number; total: number }
  meanSquares?: { between: number; within: number }
  postHocComparisons?: readonly PostHocComparison[]
  postHocMethod?: string
  warnings: readonly AnalysisIssue[]
}

interface PostHocComparison {
  firstGroup: string
  secondGroup: string
  meanDifference: number
  adjustedPValue: number
  lower: number
  upper: number
}

interface ScaledSummary {
  n: number
  scaledMean: number
  scaledVariance: number
}

function createWarning(code: string, message: string): AnalysisIssue {
  return { code, message, severity: 'warning' }
}

function finiteResult(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} is outside the representable JavaScript number range.`)
  }
  return value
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

function summarizeScaled(values: readonly number[], scale: number): ScaledSummary {
  if (values.length < 2) throw new RangeError('Each comparison group requires at least two observations.')
  const scaledValues = values.map((value) => value / scale)
  const scaledMean = compensatedSum(scaledValues.map((value) => value / values.length))
  const squaredDeviations = scaledValues.map((value) => (value - scaledMean) ** 2)
  return {
    n: values.length,
    scaledMean,
    scaledVariance: compensatedSum(squaredDeviations) / (values.length - 1),
  }
}

export function summarizeGroups(groups: readonly { label: string; values: readonly number[] }[]): {
  scale: number
  summaries: GroupSummary[]
} {
  let scale = 0
  let sampleSize = 0
  for (const group of groups) {
    sampleSize += group.values.length
    for (const value of group.values) {
      if (!Number.isFinite(value)) throw new RangeError('Group comparisons accept only finite numeric observations.')
      scale = Math.max(scale, Math.abs(value))
    }
  }
  if (sampleSize === 0) throw new RangeError('Group comparison requires valid observations.')
  if (scale === 0) scale = 1

  const summaries = groups.map(({ label, values }) => {
    const summary = summarizeScaled(values, scale)
    return {
      label,
      n: summary.n,
      scaledMean: summary.scaledMean,
      scaledVariance: summary.scaledVariance,
      mean: finiteResult(summary.scaledMean * scale, `Mean for group "${label}"`),
      standardDeviation: finiteResult(Math.sqrt(summary.scaledVariance) * scale, `Standard deviation for group "${label}"`),
    }
  })
  return { scale, summaries }
}

function classifyCategory(value: unknown): { key: string; label: string } {
  if (typeof value === 'string') return { key: `string:${value}`, label: value }
  if (typeof value === 'number' && Number.isFinite(value)) return { key: `number:${value}`, label: String(value) }
  if (typeof value === 'boolean') return { key: `boolean:${value}`, label: String(value) }
  throw new RangeError('Grouping variables must contain only finite numbers, strings, or boolean category values.')
}

export function collectGroupValues(
  input: AnalysisInput,
  rowIndices: readonly number[],
  responseName: string,
  groupName: string,
): { label: string; values: number[] }[] {
  const groups = new Map<string, { label: string; type: string; values: number[] }>()
  for (const rowIndex of rowIndices) {
    const row = input.dataset.rows[rowIndex]
    const response = row[responseName]
    if (typeof response !== 'number' || !Number.isFinite(response)) {
      throw new RangeError(`Variable "${responseName}" contains an invalid numeric complete observation.`)
    }
    const category = classifyCategory(row[groupName])
    let group = groups.get(category.key)
    if (!group) {
      group = { label: category.label, type: typeof row[groupName], values: [] }
      groups.set(category.key, group)
    }
    group.values.push(response)
  }
  const labels = new Map<string, number>()
  for (const group of groups.values()) labels.set(group.label, (labels.get(group.label) ?? 0) + 1)
  return [...groups.values()].map((group) => ({
    label: (labels.get(group.label) ?? 0) > 1 ? `${group.label} (${group.type})` : group.label,
    values: group.values,
  }))
}

export function validateGroupInput(
  input: AnalysisInput,
  baseValidation: AnalysisValidationResult | undefined,
  minimumGroupCount: number,
  maximumGroupCount?: number,
): AnalysisValidationResult {
  if (!baseValidation?.valid || !baseValidation.completeCaseRowIndices?.length) {
    return createAnalysisValidationResult()
  }
  const responseName = input.variables.value?.[0]
  const groupName = input.variables.group?.[0]
  if (!responseName || !groupName) return createAnalysisValidationResult()

  const errors: AnalysisIssue[] = []
  let groups: { label: string; values: number[] }[]
  try {
    groups = collectGroupValues(input, baseValidation.completeCaseRowIndices, responseName, groupName)
  } catch (error) {
    errors.push({
      code: 'invalid-group-value',
      message: error instanceof Error ? error.message : 'Grouping variable contains an invalid category value.',
      severity: 'error',
      variable: groupName,
    })
    return createAnalysisValidationResult(errors)
  }

  if (groups.length < minimumGroupCount || (maximumGroupCount !== undefined && groups.length > maximumGroupCount)) {
    errors.push({
      code: 'invalid-group-count',
      message: maximumGroupCount === undefined
        ? `This analysis requires at least ${minimumGroupCount} observed groups; ${groups.length} remain after complete-case handling.`
        : `This analysis requires exactly ${maximumGroupCount} observed groups; ${groups.length} remain after complete-case handling.`,
      severity: 'error',
      variable: groupName,
    })
  }
  for (const group of groups) {
    if (group.values.length < 2) {
      errors.push({
        code: 'insufficient-group-size',
        message: `Group "${group.label}" has ${group.values.length} observation(s); at least two are required.`,
        severity: 'error',
        variable: groupName,
      })
    }
  }
  return createAnalysisValidationResult(errors)
}

export function validatePairedInput(
  input: AnalysisInput,
  baseValidation?: AnalysisValidationResult,
  analysisName = 'Paired-samples t-test',
): AnalysisValidationResult {
  if (!baseValidation?.valid || !baseValidation.completeCaseRowIndices?.length) {
    return createAnalysisValidationResult()
  }
  const first = input.variables.first?.[0]
  const second = input.variables.second?.[0]
  if (!first || !second) return createAnalysisValidationResult()
  const errors: AnalysisIssue[] = []
  if (first === second) {
    errors.push({
      code: 'duplicate-paired-measurement',
      message: `${analysisName} requires two different measurement variables.`,
      severity: 'error',
      field: 'variables.second',
      variable: second,
    })
  }
  if (baseValidation.completeCaseRowIndices.length < 2) {
    errors.push({
      code: 'insufficient-paired-observations',
      message: `${analysisName} requires at least two complete matched pairs.`,
      severity: 'error',
      field: 'variables',
    })
  }
  return createAnalysisValidationResult(errors)
}

function calculateIndependentT(
  firstValues: readonly number[],
  secondValues: readonly number[],
  method: 'independentT' | 'welchT',
  groupLabels: readonly [string, string] = ['Group 1', 'Group 2'],
): GroupComparisonCalculation {
  if (firstValues.length < 2 || secondValues.length < 2) {
    throw new RangeError('Independent-samples t-tests require at least two observations in each group.')
  }
  const { scale, summaries } = summarizeGroups([
    { label: groupLabels[0], values: firstValues },
    { label: groupLabels[1], values: secondValues },
  ])
  const [first, second] = summaries
  const differenceScaled = first.scaledMean - second.scaledMean
  const meanDifference = finiteResult(differenceScaled * scale, 'Mean difference')
  let standardErrorSquared: number
  let degreesOfFreedom: number
  let pooledStandardDeviation: number | undefined

  if (method === 'independentT') {
    degreesOfFreedom = first.n + second.n - 2
    const pooledVariance = (
      (first.n - 1) * first.scaledVariance + (second.n - 1) * second.scaledVariance
    ) / degreesOfFreedom
    if (pooledVariance === 0) {
      throw new RangeError('The pooled-variance t-test is undefined when both groups have zero within-group variance.')
    }
    standardErrorSquared = pooledVariance * (1 / first.n + 1 / second.n)
    pooledStandardDeviation = finiteResult(Math.sqrt(pooledVariance) * scale, 'Pooled standard deviation')
  } else {
    const firstComponent = first.scaledVariance / first.n
    const secondComponent = second.scaledVariance / second.n
    standardErrorSquared = firstComponent + secondComponent
    const denominator = (firstComponent ** 2) / (first.n - 1)
      + (secondComponent ** 2) / (second.n - 1)
    if (denominator === 0 || standardErrorSquared === 0) {
      throw new RangeError('Welch t-test inference is undefined when both groups have zero within-group variance.')
    }
    degreesOfFreedom = (standardErrorSquared ** 2) / denominator
  }

  if (standardErrorSquared === 0) {
    throw new RangeError('The t-statistic is undefined because the estimated standard error is zero.')
  }
  const standardErrorScaled = Math.sqrt(standardErrorSquared)
  const statistic = differenceScaled / standardErrorScaled
  const pValue = twoSidedStudentTPValue(statistic, degreesOfFreedom)
  const critical = studentTCriticalValue(GROUP_COMPARISON_CONFIDENCE_LEVEL, degreesOfFreedom)
  const margin = finiteResult(critical * standardErrorScaled * scale, 'Mean-difference confidence interval')
  const confidenceInterval = {
    lower: finiteResult(meanDifference - margin, 'Lower confidence bound'),
    upper: finiteResult(meanDifference + margin, 'Upper confidence bound'),
    level: GROUP_COMPARISON_CONFIDENCE_LEVEL,
  }
  const denominator = method === 'independentT'
    ? Math.sqrt(((first.n - 1) * first.scaledVariance + (second.n - 1) * second.scaledVariance) / degreesOfFreedom)
    : Math.sqrt((first.scaledVariance + second.scaledVariance) / 2)
  const effectSize = denominator === 0
    ? undefined
    : {
      name: method === 'independentT' ? "Cohen's d" : "Cohen's d_av",
      value: differenceScaled / denominator,
      interpretation: method === 'independentT'
        ? 'Mean difference divided by the pooled within-group sample standard deviation.'
        : 'Mean difference divided by the square root of the unweighted average of the two sample variances.',
    }
  const warnings: AnalysisIssue[] = []
  if (method === 'welchT' && (first.scaledVariance === 0 || second.scaledVariance === 0)) {
    warnings.push(createWarning(
      'welch-zero-variance-group',
      'At least one group has zero sample variance; Welch inference is based on the other group’s variance and should be interpreted cautiously.',
    ))
  }
  return {
    method,
    sampleSize: first.n + second.n,
    groupSummaries: summaries,
    testStatistic: statistic,
    pValue,
    degreesOfFreedom,
    meanDifference,
    pooledStandardDeviation,
    confidenceInterval,
    effectSize,
    warnings,
  }
}

function calculatePairedT(
  firstValues: readonly number[],
  secondValues: readonly number[],
): GroupComparisonCalculation {
  if (firstValues.length !== secondValues.length || firstValues.length < 2) {
    throw new RangeError('Paired-samples t-test requires at least two equally sized matched measurements.')
  }
  const differences = new Array<number>(firstValues.length)
  let scale = 0
  for (let index = 0; index < firstValues.length; index += 1) {
    if (!Number.isFinite(firstValues[index]) || !Number.isFinite(secondValues[index])) {
      throw new RangeError('Paired-samples t-test accepts only finite measurements.')
    }
    const difference = firstValues[index] - secondValues[index]
    if (!Number.isFinite(difference)) {
      throw new RangeError('A paired difference is outside the representable JavaScript number range.')
    }
    differences[index] = difference
    scale = Math.max(scale, Math.abs(difference))
  }
  if (differences.every((difference) => difference === differences[0])) {
    throw new RangeError('Paired-samples t-test inference is undefined because all matched differences are identical.')
  }
  if (scale === 0) scale = 1
  const differenceSummary = summarizeScaled(differences, scale)
  if (differenceSummary.scaledVariance === 0) {
    throw new RangeError('Paired-samples t-test inference is undefined because all matched differences are identical.')
  }
  const meanDifference = finiteResult(differenceSummary.scaledMean * scale, 'Paired mean difference')
  const standardDeviation = finiteResult(Math.sqrt(differenceSummary.scaledVariance) * scale, 'Standard deviation of paired differences')
  const standardErrorScaled = Math.sqrt(differenceSummary.scaledVariance / differences.length)
  const statistic = differenceSummary.scaledMean / standardErrorScaled
  const degreesOfFreedom = differences.length - 1
  const pValue = twoSidedStudentTPValue(statistic, degreesOfFreedom)
  const margin = finiteResult(
    studentTCriticalValue(GROUP_COMPARISON_CONFIDENCE_LEVEL, degreesOfFreedom)
      * standardErrorScaled
      * scale,
    'Paired mean-difference confidence interval',
  )
  const warnings = [
    createWarning(
      'paired-row-matching',
      'Pairs are matched by the same dataset row identity; rows with either measurement missing are excluded as incomplete pairs.',
    ),
  ]
  return {
    method: 'pairedT',
    sampleSize: differences.length,
    groupSummaries: [
      summarizeGroups([{ label: 'First measurement', values: firstValues }]).summaries[0],
      summarizeGroups([{ label: 'Second measurement', values: secondValues }]).summaries[0],
    ],
    testStatistic: statistic,
    pValue,
    degreesOfFreedom,
    meanDifference,
    pairedDifferenceStandardDeviation: standardDeviation,
    confidenceInterval: {
      lower: finiteResult(meanDifference - margin, 'Lower paired confidence bound'),
      upper: finiteResult(meanDifference + margin, 'Upper paired confidence bound'),
      level: GROUP_COMPARISON_CONFIDENCE_LEVEL,
    },
    effectSize: {
      name: "Cohen's dz",
      value: differenceSummary.scaledMean / Math.sqrt(differenceSummary.scaledVariance),
      interpretation: 'Mean paired difference divided by the sample standard deviation of paired differences.',
    },
    warnings,
  }
}

function calculateOneWayAnova(
  groups: readonly { label: string; values: readonly number[] }[],
  method: 'oneWayAnova' | 'welchAnova',
): GroupComparisonCalculation {
  if (groups.length < 3 || groups.some(({ values }) => values.length < 2)) {
    throw new RangeError('One-way group comparison requires at least three groups with two or more observations each.')
  }
  const { scale, summaries } = summarizeGroups(groups)
  const sampleSize = summaries.reduce((sum, summary) => sum + summary.n, 0)
  const groupCount = summaries.length
  const grandMean = compensatedSum(summaries.map((summary) => (
    summary.n * summary.scaledMean / sampleSize
  )))
  const between = compensatedSum(summaries.map((summary) => (
    summary.n * (summary.scaledMean - grandMean) ** 2
  )))
  const within = compensatedSum(summaries.map((summary) => (
    (summary.n - 1) * summary.scaledVariance
  )))
  const total = between + within
  if (total === 0) throw new RangeError('Group comparison is undefined because the outcome is constant across all groups.')

  const betweenDegrees = groupCount - 1
  const withinDegrees = sampleSize - groupCount
  const warnings: AnalysisIssue[] = []
  let statistic: number | null
  let testStatisticLimit: GroupComparisonCalculation['testStatisticLimit']
  let pValue: number
  let degreesOfFreedom: GroupComparisonCalculation['degreesOfFreedom']
  let sumsOfSquares: GroupComparisonCalculation['sumsOfSquares']
  let meanSquares: GroupComparisonCalculation['meanSquares']
  let effectSize: GroupComparisonCalculation['effectSize']
  let postHocComparisons: readonly PostHocComparison[] | undefined
  let postHocMethod: string | undefined

  if (method === 'oneWayAnova') {
    if (within === 0) {
      statistic = null
      testStatisticLimit = 'positive-infinity'
      pValue = 0
      warnings.push(createWarning(
        'zero-within-group-variance',
        'All observations within each group are identical but group means differ; the ordinary ANOVA F-statistic is represented by its positive-infinity limit.',
      ))
    } else {
      statistic = (between / betweenDegrees) / (within / withinDegrees)
      if (!Number.isFinite(statistic)) {
        statistic = null
        testStatisticLimit = 'positive-infinity'
        pValue = 0
      } else {
        pValue = fDistributionSurvivalPValue(statistic, betweenDegrees, withinDegrees)
      }
    }
    const meanSquareWithin = within / withinDegrees
    const omegaDenominator = total + meanSquareWithin
    const etaSquared = between / total
    const omegaSquared = omegaDenominator === 0
      ? undefined
      : (between - betweenDegrees * meanSquareWithin) / omegaDenominator
    sumsOfSquares = {
      between: finiteResult(between * scale * scale, 'Between-group sum of squares'),
      within: finiteResult(within * scale * scale, 'Within-group sum of squares'),
      total: finiteResult(total * scale * scale, 'Total sum of squares'),
    }
    meanSquares = {
      between: finiteResult((between / betweenDegrees) * scale * scale, 'Between-group mean square'),
      within: finiteResult(meanSquareWithin * scale * scale, 'Within-group mean square'),
    }
    effectSize = {
      name: 'Eta-squared',
      value: etaSquared,
      interpretation: 'Between-group sum of squares divided by total sum of squares.',
    }
    if (omegaSquared !== undefined) {
      warnings.push(createWarning(
        'omega-squared-small-sample-estimate',
        'Omega-squared is a bias-adjusted sample effect estimate and can be negative; it has not been truncated.',
      ))
    }
    if (pValue < postHocAlpha) {
      if (within > 0) {
        postHocComparisons = calculateTukeyKramer(summaries, scale, within / withinDegrees, withinDegrees)
        postHocMethod = 'Tukey-Kramer studentized-range adjustment'
      } else {
        warnings.push(createWarning(
          'tukey-posthoc-undefined',
          'Tukey-Kramer intervals and adjusted p-values are undefined when within-group variance is zero.',
        ))
      }
    }
    degreesOfFreedom = { numerator: betweenDegrees, denominator: withinDegrees }
  } else {
    if (summaries.some((summary) => summary.scaledVariance === 0)) {
      throw new RangeError('Welch ANOVA is undefined when any group has zero within-group sample variance.')
    }
    const weights = summaries.map((summary) => summary.n / summary.scaledVariance)
    const maximumWeight = Math.max(...weights)
    if (!Number.isFinite(maximumWeight)) {
      throw new RangeError('Welch ANOVA weights are outside the representable numeric range.')
    }
    const normalizedWeights = weights.map((weight) => weight / maximumWeight)
    const totalWeight = compensatedSum(normalizedWeights)
    const weightedMean = compensatedSum(summaries.map((summary, index) => (
      normalizedWeights[index] * summary.scaledMean
    ))) / totalWeight
    const correctionSum = compensatedSum(summaries.map((summary, index) => (
      ((1 - normalizedWeights[index] / totalWeight) ** 2) / (summary.n - 1)
    )))
    const correction = 1 + (2 * (groupCount - 2) / (groupCount ** 2 - 1)) * correctionSum
    const weightedDeviation = compensatedSum(summaries.map((summary, index) => (
      normalizedWeights[index] * (summary.scaledMean - weightedMean) ** 2
    ))) / betweenDegrees
    const rawStatistic = (weightedDeviation * maximumWeight) / correction
    statistic = Number.isFinite(rawStatistic) ? rawStatistic : null
    if (statistic === null) {
      testStatisticLimit = 'positive-infinity'
      pValue = 0
    } else {
      pValue = fDistributionSurvivalPValue(statistic, betweenDegrees, (groupCount ** 2 - 1) / (3 * correctionSum))
    }
    const denominatorDegrees = (groupCount ** 2 - 1) / (3 * correctionSum)
    degreesOfFreedom = { numerator: betweenDegrees, denominator: denominatorDegrees }
    effectSize = {
      name: 'Welch F-based eta-squared (approximate)',
      value: statistic === null ? 1 : (statistic * betweenDegrees) / (statistic * betweenDegrees + denominatorDegrees),
      interpretation: 'F-based approximate effect measure from Welch’s statistic and Satterthwaite degrees of freedom; it is not the ordinary ANOVA eta-squared.',
    }
    if (pValue < postHocAlpha && statistic !== null) {
      postHocComparisons = calculateGamesHowell(summaries, scale)
      postHocMethod = 'Games-Howell studentized-range adjustment'
    } else if (pValue < postHocAlpha) {
      warnings.push(createWarning(
        'games-howell-posthoc-undefined',
        'Games-Howell pairwise inference is unavailable because the Welch F-statistic exceeds the finite numeric range.',
      ))
    }
    sumsOfSquares = {
      between: finiteResult(between * scale * scale, 'Descriptive between-group sum of squares'),
      within: finiteResult(within * scale * scale, 'Descriptive within-group sum of squares'),
      total: finiteResult(total * scale * scale, 'Descriptive total sum of squares'),
    }
    meanSquares = {
      between: finiteResult((between / betweenDegrees) * scale * scale, 'Descriptive between-group mean square'),
      within: finiteResult((within / withinDegrees) * scale * scale, 'Descriptive within-group mean square'),
    }
  }

  return {
    method,
    sampleSize,
    groupSummaries: summaries,
    testStatistic: statistic,
    ...(testStatisticLimit ? { testStatisticLimit } : {}),
    pValue,
    degreesOfFreedom,
    sumsOfSquares,
    meanSquares,
    effectSize,
    postHocComparisons,
    postHocMethod,
    warnings,
  }
}

function calculateTukeyKramer(
  summaries: readonly GroupSummary[],
  scale: number,
  meanSquareWithin: number,
  degreesOfFreedom: number,
): PostHocComparison[] {
  const criticalValue = studentizedRangeCriticalValue(0.95, summaries.length, degreesOfFreedom)
  const comparisons: PostHocComparison[] = []
  for (let firstIndex = 0; firstIndex < summaries.length; firstIndex += 1) {
    const first = summaries[firstIndex]
    for (let secondIndex = firstIndex + 1; secondIndex < summaries.length; secondIndex += 1) {
      const second = summaries[secondIndex]
      const differenceScaled = first.scaledMean - second.scaledMean
      const standardError = Math.sqrt(meanSquareWithin * (1 / first.n + 1 / second.n) / 2)
      const rangeStatistic = Math.abs(differenceScaled) / standardError
      const adjustedPValue = studentizedRangeSurvivalPValue(rangeStatistic, summaries.length, degreesOfFreedom)
      const margin = finiteResult(criticalValue * standardError * scale, 'Tukey-Kramer confidence interval')
      const difference = finiteResult(differenceScaled * scale, 'Pairwise mean difference')
      comparisons.push({
        firstGroup: first.label,
        secondGroup: second.label,
        meanDifference: difference,
        adjustedPValue,
        lower: finiteResult(difference - margin, 'Tukey-Kramer lower confidence bound'),
        upper: finiteResult(difference + margin, 'Tukey-Kramer upper confidence bound'),
      })
    }
  }
  return comparisons
}

function calculateGamesHowell(
  summaries: readonly GroupSummary[],
  scale: number,
): PostHocComparison[] {
  const comparisons: PostHocComparison[] = []
  for (let firstIndex = 0; firstIndex < summaries.length; firstIndex += 1) {
    const first = summaries[firstIndex]
    for (let secondIndex = firstIndex + 1; secondIndex < summaries.length; secondIndex += 1) {
      const second = summaries[secondIndex]
      const firstComponent = first.scaledVariance / first.n
      const secondComponent = second.scaledVariance / second.n
      const standardErrorSquared = firstComponent + secondComponent
      const degreesOfFreedom = (standardErrorSquared ** 2) / (
        (firstComponent ** 2) / (first.n - 1)
        + (secondComponent ** 2) / (second.n - 1)
      )
      const differenceScaled = first.scaledMean - second.scaledMean
      const rangeStatistic = Math.abs(differenceScaled) / Math.sqrt(standardErrorSquared / 2)
      const adjustedPValue = studentizedRangeSurvivalPValue(rangeStatistic, summaries.length, degreesOfFreedom)
      const criticalValue = studentizedRangeCriticalValue(0.95, summaries.length, degreesOfFreedom)
      const margin = finiteResult(
        criticalValue * Math.sqrt(standardErrorSquared / 2) * scale,
        'Games-Howell confidence interval',
      )
      const difference = finiteResult(differenceScaled * scale, 'Pairwise mean difference')
      comparisons.push({
        firstGroup: first.label,
        secondGroup: second.label,
        meanDifference: difference,
        adjustedPValue,
        lower: finiteResult(difference - margin, 'Games-Howell lower confidence bound'),
        upper: finiteResult(difference + margin, 'Games-Howell upper confidence bound'),
      })
    }
  }
  return comparisons
}

function makeGroupSummaries(
  summaries: readonly GroupSummary[],
  variable: string,
): AnalysisDescriptiveSummary[] {
  return summaries.map((summary) => ({
    variable: `${variable} (${summary.label})`,
    n: summary.n,
    mean: summary.mean,
    standardDeviation: summary.standardDeviation,
  }))
}

function makeGroupTable(summaries: readonly GroupSummary[]): AnalysisResultTable {
  return {
    columns: [
      { key: 'group', label: 'Group' },
      { key: 'n', label: 'n' },
      { key: 'mean', label: 'Mean' },
      { key: 'standardDeviation', label: 'Sample SD' },
    ],
    rows: summaries.map(({ label, n, mean: groupMean, standardDeviation }) => ({
      group: label,
      n,
      mean: groupMean,
      standardDeviation,
    })),
  }
}

function makeSumsOfSquaresTable(calculation: GroupComparisonCalculation): AnalysisResultTable | undefined {
  if (!calculation.sumsOfSquares || !calculation.meanSquares) return undefined
  const degrees = calculation.degreesOfFreedom
  const betweenDegrees = typeof degrees === 'number' ? null : degrees.numerator
  const withinDegrees = typeof degrees === 'number' ? null : degrees.denominator
  return {
    columns: [
      { key: 'source', label: 'Source' },
      { key: 'sumOfSquares', label: 'Sum of squares' },
      { key: 'degreesOfFreedom', label: 'Degrees of freedom' },
      { key: 'meanSquare', label: 'Mean square' },
    ],
    rows: [
      { source: 'Between groups', sumOfSquares: calculation.sumsOfSquares.between, degreesOfFreedom: betweenDegrees, meanSquare: calculation.meanSquares.between },
      { source: 'Within groups', sumOfSquares: calculation.sumsOfSquares.within, degreesOfFreedom: withinDegrees, meanSquare: calculation.meanSquares.within },
      { source: 'Total', sumOfSquares: calculation.sumsOfSquares.total, degreesOfFreedom: null, meanSquare: null },
    ],
  }
}

function makePostHocTable(calculation: GroupComparisonCalculation): AnalysisResultTable | undefined {
  if (!calculation.postHocComparisons) return undefined
  return {
    columns: [
      { key: 'comparison', label: 'Comparison' },
      { key: 'meanDifference', label: 'Mean difference' },
      { key: 'adjustedPValue', label: 'Adjusted p-value' },
      { key: 'lower', label: '95% CI lower' },
      { key: 'upper', label: '95% CI upper' },
    ],
    rows: calculation.postHocComparisons.map((comparison) => ({
      comparison: `${comparison.firstGroup} − ${comparison.secondGroup}`,
      meanDifference: comparison.meanDifference,
      adjustedPValue: comparison.adjustedPValue,
      lower: comparison.lower,
      upper: comparison.upper,
    })),
  }
}

function getNumericValues(
  input: AnalysisInput,
  rowIndices: readonly number[],
  variable: string,
): number[] {
  return rowIndices.map((rowIndex) => {
    const value = input.dataset.rows[rowIndex][variable]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new RangeError(`Variable "${variable}" contains an invalid numeric complete observation.`)
    }
    return value
  })
}

function computeGroupAnalysis(
  method: GroupComparisonMethod,
  input: AnalysisInput,
  context: AnalysisComputationContext,
): AnalysisResult {
  let calculation: GroupComparisonCalculation
  let variable: string
  let summaryLabel: string
  if (method === 'pairedT') {
    const firstName = input.variables.first?.[0]
    const secondName = input.variables.second?.[0]
    if (!firstName || !secondName) throw new Error('Paired-samples t-test requires two measurement variables.')
    const firstValues = getNumericValues(input, context.completeCaseRowIndices, firstName)
    const secondValues = getNumericValues(input, context.completeCaseRowIndices, secondName)
    calculation = calculatePairedT(firstValues, secondValues)
    variable = `${firstName} − ${secondName}`
    summaryLabel = `Paired-samples t-test for ${firstName} and ${secondName}`
  } else {
    const responseName = input.variables.value?.[0]
    const groupName = input.variables.group?.[0]
    if (!responseName || !groupName) throw new Error('Group comparison requires one numeric outcome and one categorical grouping variable.')
    const groups = collectGroupValues(input, context.completeCaseRowIndices, responseName, groupName)
    calculation = method === 'independentT' || method === 'welchT'
      ? calculateIndependentT(
        groups[0]?.values ?? [],
        groups[1]?.values ?? [],
        method,
        [groups[0]?.label ?? 'Group 1', groups[1]?.label ?? 'Group 2'],
      )
      : calculateOneWayAnova(groups, method)
    variable = responseName
    summaryLabel = `${getMethodName(method)} for ${responseName} by ${groupName}`
  }

  const confidenceIntervals = calculation.confidenceInterval
    ? [{ estimateId: 'mean-difference', ...calculation.confidenceInterval }]
    : undefined
  const estimates = calculation.meanDifference === undefined
    ? []
    : [
      { id: 'mean-difference', label: 'Mean difference', value: calculation.meanDifference },
      ...(calculation.pairedDifferenceStandardDeviation === undefined
        ? []
        : [{
          id: 'paired-difference-standard-deviation',
          label: 'Standard deviation of paired differences',
          value: calculation.pairedDifferenceStandardDeviation,
        }]),
      ...(calculation.pooledStandardDeviation === undefined
        ? []
        : [{ id: 'pooled-standard-deviation', label: 'Pooled standard deviation', value: calculation.pooledStandardDeviation }]),
    ]
  if (calculation.sumsOfSquares) {
    const descriptivePrefix = method === 'welchAnova' ? 'Descriptive ' : ''
    estimates.push(
      { id: 'between-sum-of-squares', label: `${descriptivePrefix}between-group sum of squares`, value: calculation.sumsOfSquares.between },
      { id: 'within-sum-of-squares', label: `${descriptivePrefix}within-group sum of squares`, value: calculation.sumsOfSquares.within },
      { id: 'total-sum-of-squares', label: `${descriptivePrefix}total sum of squares`, value: calculation.sumsOfSquares.total },
    )
  }
  if (calculation.meanSquares) {
    const descriptivePrefix = method === 'welchAnova' ? 'Descriptive ' : ''
    estimates.push(
      { id: 'between-mean-square', label: `${descriptivePrefix}between-group mean square`, value: calculation.meanSquares.between },
      { id: 'within-mean-square', label: `${descriptivePrefix}within-group mean square`, value: calculation.meanSquares.within },
    )
  }

  const tables = [makeGroupTable(calculation.groupSummaries)]
  const sumsOfSquaresTable = makeSumsOfSquaresTable(calculation)
  if (sumsOfSquaresTable) tables.push(sumsOfSquaresTable)
  const postHocTable = makePostHocTable(calculation)
  if (postHocTable) tables.push(postHocTable)

  const testName = method === 'independentT'
    ? "Student's independent-samples t"
    : method === 'welchT'
      ? "Welch's independent-samples t"
      : method === 'pairedT'
        ? "Paired-samples t"
        : method === 'oneWayAnova'
          ? 'One-way ANOVA F'
          : "Welch's ANOVA F"
  const isOmnibus = method === 'oneWayAnova' || method === 'welchAnova'
  const postHocUnavailable = calculation.warnings.some(({ code }) => code.includes('posthoc'))
  const postHocStatus = calculation.postHocMethod
    ?? (isOmnibus
      ? postHocUnavailable
        ? 'unavailable; see warnings'
        : 'not run; omnibus p-value is not below 0.05'
      : 'not applicable')
  const assumptionChecks = method === 'pairedT'
    ? [
      { id: 'paired-observations', label: 'Matched observations', status: 'not-tested' as const, detail: 'Measurements are paired by dataset row identity; correctness of this design relationship must be established by the study.' },
      { id: 'paired-normality', label: 'Approximate normality of differences', status: 'not-tested' as const, detail: 'The distribution of paired differences was not tested.' },
    ]
    : [
      { id: 'independence', label: 'Independent observations', status: 'not-tested' as const, detail: 'Independence depends on study design and was not tested.' },
      { id: 'normality', label: method === 'independentT' || method === 'welchT' ? 'Approximate normality within groups' : 'Approximate normality within groups', status: 'not-tested' as const, detail: 'Group distributions were not formally tested for normality.' },
      ...(method === 'independentT' || method === 'oneWayAnova'
        ? [{ id: 'equal-variances', label: 'Homogeneity of variance', status: 'not-tested' as const, detail: 'Equal population variances were assumed for the selected pooled-variance method; they were not tested.' }]
        : []),
    ]

  return {
    schemaVersion: 1,
    analysisId: GROUP_COMPARISON_IDS[method],
    summary: `${summaryLabel}; ${calculation.sampleSize} complete observation(s).`,
    estimates,
    testStatistic: {
      name: testName,
      value: calculation.testStatistic,
      ...(calculation.testStatisticLimit ? { limit: calculation.testStatisticLimit } : {}),
      pValue: calculation.pValue,
      pValueKind: 'raw',
      degreesOfFreedom: calculation.degreesOfFreedom,
    },
    ...(confidenceIntervals ? { confidenceIntervals } : {}),
    ...(calculation.effectSize ? { effectSizes: [calculation.effectSize] } : {}),
    sampleSizes: method === 'pairedT'
      ? [{ group: 'Matched pairs', n: calculation.sampleSize }]
      : calculation.groupSummaries.map(({ label, n }) => ({ group: label, n })),
    descriptiveSummaries: makeGroupSummaries(calculation.groupSummaries, variable),
    tables,
    assumptionChecks,
    warnings: calculation.warnings,
    metadata: {
      method,
      missingObservations: context.missingObservationCount,
      confidenceLevel: GROUP_COMPARISON_CONFIDENCE_LEVEL,
      postHocMethod: postHocStatus,
      postHocAlpha,
      pValueMethod: method === 'independentT' || method === 'welchT' || method === 'pairedT'
        ? 'two-sided Student-t distribution'
        : 'F-distribution survival probability',
      effectSizeDefinition: calculation.effectSize?.interpretation ?? '',
      includesCausalityClaim: false,
    },
  }
}

function getMethodName(method: GroupComparisonMethod): string {
  switch (method) {
    case 'independentT': return "Student's independent-samples t-test"
    case 'welchT': return "Welch's independent-samples t-test"
    case 'pairedT': return 'Paired-samples t-test'
    case 'oneWayAnova': return 'One-way ANOVA'
    case 'welchAnova': return "Welch's ANOVA"
  }
}

function createGroupDefinition(
  method: GroupComparisonMethod,
  variableRequirements: AnalysisDefinition['variableRequirements'],
  requiredVariableCount: number,
  minimumSampleSize: number,
  validateInput: NonNullable<AnalysisDefinition['validateInput']>,
): AnalysisDefinition {
  const id = GROUP_COMPARISON_IDS[method]
  return {
    id,
    name: getMethodName(method),
    description: getMethodDescription(method),
    category: 'group-comparison',
    requiredVariableCount,
    minimumSampleSize,
    variableRequirements,
    validateInput,
    compute: (input, context) => computeGroupAnalysis(method, input, context),
    resultSchema: {
      sections: ['summary', 'estimates', 'testStatistic', 'confidenceIntervals', 'effectSizes', 'sampleSizes', 'descriptiveSummaries', 'tables', 'assumptionChecks', 'warnings', 'metadata'],
    },
    visualizations: ['table', 'box-plot'],
  }
}

function getMethodDescription(method: GroupComparisonMethod): string {
  switch (method) {
    case 'independentT': return 'Compare the means of exactly two independent groups using a pooled-variance Student t-test.'
    case 'welchT': return 'Compare the means of exactly two independent groups without assuming equal variances.'
    case 'pairedT': return 'Compare two matched measurements using differences from the same dataset rows.'
    case 'oneWayAnova': return 'Compare the means of three or more independent groups using one-way ANOVA and Tukey-Kramer follow-ups when significant.'
    case 'welchAnova': return 'Compare three or more independent group means without assuming equal variances, with Games-Howell follow-ups when significant.'
  }
}

function validateGroupMethod(
  minimumGroups: number,
  maximumGroups?: number,
): NonNullable<AnalysisDefinition['validateInput']> {
  return (input, _definition, baseValidation) => validateGroupInput(input, baseValidation, minimumGroups, maximumGroups)
}

const valueAndGroupRequirements: AnalysisDefinition['variableRequirements'] = [
  { key: 'value', label: 'Numeric outcome', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
  { key: 'group', label: 'Categorical grouping variable', acceptedTypes: ['category', 'text'], minCount: 1, maxCount: 1 },
]

export const independentSamplesTAnalysis = analysisRegistry.get(GROUP_COMPARISON_IDS.independentT)
  ?? analysisRegistry.register(createGroupDefinition(
    'independentT',
    valueAndGroupRequirements,
    2,
    4,
    validateGroupMethod(2, 2),
  ))

export const welchIndependentSamplesTAnalysis = analysisRegistry.get(GROUP_COMPARISON_IDS.welchT)
  ?? analysisRegistry.register(createGroupDefinition(
    'welchT',
    valueAndGroupRequirements,
    2,
    4,
    validateGroupMethod(2, 2),
  ))

export const pairedSamplesTAnalysis = analysisRegistry.get(GROUP_COMPARISON_IDS.pairedT)
  ?? analysisRegistry.register(createGroupDefinition(
    'pairedT',
    [
      { key: 'first', label: 'First measurement', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
      { key: 'second', label: 'Second measurement', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
    ],
    2,
    2,
    (input, _definition, baseValidation) => validatePairedInput(input, baseValidation),
  ))

export const oneWayAnovaAnalysis = analysisRegistry.get(GROUP_COMPARISON_IDS.oneWayAnova)
  ?? analysisRegistry.register(createGroupDefinition(
    'oneWayAnova',
    valueAndGroupRequirements,
    2,
    6,
    validateGroupMethod(3),
  ))

export const welchAnovaAnalysis = analysisRegistry.get(GROUP_COMPARISON_IDS.welchAnova)
  ?? analysisRegistry.register(createGroupDefinition(
    'welchAnova',
    valueAndGroupRequirements,
    2,
    6,
    validateGroupMethod(3),
  ))

export function calculateIndependentSamplesTTest(
  firstValues: readonly number[],
  secondValues: readonly number[],
  equalVariances = true,
): GroupComparisonCalculation {
  return calculateIndependentT(firstValues, secondValues, equalVariances ? 'independentT' : 'welchT')
}

export function calculatePairedSamplesTTest(
  firstValues: readonly number[],
  secondValues: readonly number[],
): GroupComparisonCalculation {
  return calculatePairedT(firstValues, secondValues)
}

export function calculateOneWayGroupComparison(
  groups: readonly { label: string; values: readonly number[] }[],
  equalVariances = true,
): GroupComparisonCalculation {
  return calculateOneWayAnova(groups, equalVariances ? 'oneWayAnova' : 'welchAnova')
}
