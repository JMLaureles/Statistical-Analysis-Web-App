import type {
  AnalysisResultSection,
  AnalysisConfidenceInterval,
  AnalysisResultSchema,
  AnalysisValidationResult as ValidationResult,
} from './types'
import { createAnalysisValidationResult } from './validation'

const resultSections: readonly AnalysisResultSection[] = [
  'summary',
  'estimates',
  'testStatistic',
  'confidenceIntervals',
  'effectSizes',
  'sampleSizes',
  'coefficients',
  'descriptiveSummaries',
  'tables',
  'diagnostics',
  'assumptionChecks',
  'metadata',
  'warnings',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isValidPValue(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 1
}

function validateConfidenceInterval(
  value: unknown,
  errors: { code: string; message: string; severity: 'error' }[],
  field: string,
): value is AnalysisConfidenceInterval {
  if (!isRecord(value)
    || typeof value.estimateId !== 'string'
    || !isFiniteNumber(value.lower)
    || !isFiniteNumber(value.upper)
    || !isFiniteNumber(value.level)
    || value.lower > value.upper
    || value.level <= 0
    || value.level >= 1) {
    errors.push({ code: 'invalid-confidence-interval', message: `Result field "${field}" must contain finite ordered bounds and a confidence level between 0 and 1.`, severity: 'error' })
    return false
  }
  return true
}

function validateTestStatistic(value: unknown, errors: { code: string; message: string; severity: 'error' }[]) {
  if (!isRecord(value) || typeof value.name !== 'string' || value.name.length === 0) {
    errors.push({ code: 'invalid-test-statistic', message: 'A test statistic requires a name.', severity: 'error' })
    return
  }
  const hasFiniteValue = isFiniteNumber(value.value)
  const hasValidLimit = value.limit === 'positive-infinity' || value.limit === 'negative-infinity'
  if ((!hasFiniteValue && !(value.value === null && hasValidLimit))
    || (hasFiniteValue && value.limit !== undefined)) {
    errors.push({ code: 'invalid-test-statistic', message: 'A test statistic requires a finite value or an explicit infinite limit.', severity: 'error' })
  }
  if (value.limit !== undefined && !hasValidLimit) {
    errors.push({ code: 'invalid-test-statistic-limit', message: 'A test statistic limit must be positive-infinity or negative-infinity.', severity: 'error' })
    return
  }
  if (value.pValue !== undefined && !isValidPValue(value.pValue)) {
    errors.push({ code: 'invalid-p-value', message: 'P-values must be finite values between 0 and 1.', severity: 'error' })
  }
  if (value.pValueKind !== undefined && value.pValueKind !== 'raw' && value.pValueKind !== 'adjusted') {
    errors.push({ code: 'invalid-p-value-kind', message: 'P-value kind must be raw or adjusted.', severity: 'error' })
  }
  if (value.pValueKind === 'adjusted' && (typeof value.pValueAdjustment !== 'string' || value.pValueAdjustment.length === 0)) {
    errors.push({ code: 'missing-p-value-adjustment', message: 'Adjusted p-values must name their adjustment method.', severity: 'error' })
  }
  if (value.degreesOfFreedom !== undefined) {
    const degrees = value.degreesOfFreedom
    const valid = isFiniteNumber(degrees)
      ? degrees > 0
      : isRecord(degrees)
        && isFiniteNumber(degrees.numerator)
        && isFiniteNumber(degrees.denominator)
        && degrees.numerator > 0
        && degrees.denominator > 0
    if (!valid) errors.push({ code: 'invalid-degrees-of-freedom', message: 'Degrees of freedom must be finite and positive.', severity: 'error' })
  }
}

function validateArraySection(
  value: unknown,
  section: string,
  errors: { code: string; message: string; severity: 'error' }[],
): value is unknown[] {
  if (!Array.isArray(value)) {
    errors.push({ code: 'invalid-result-section', message: `Result section "${section}" must be an array.`, severity: 'error' })
    return false
  }
  return true
}

export function validateAnalysisResult(
  result: unknown,
  options: { expectedAnalysisId?: string; schema?: AnalysisResultSchema } = {},
): ValidationResult {
  const errors: { code: string; message: string; severity: 'error' }[] = []
  const warnings: [] = []
  if (!isRecord(result)) {
    errors.push({ code: 'invalid-result', message: 'Analysis computation must return a result object.', severity: 'error' })
    return createAnalysisValidationResult(errors, warnings)
  }

  if (result.schemaVersion !== 1) {
    errors.push({ code: 'unsupported-result-schema', message: 'Analysis results must use schema version 1.', severity: 'error' })
  }
  if (typeof result.analysisId !== 'string' || result.analysisId.length === 0) {
    errors.push({ code: 'missing-result-analysis-id', message: 'Analysis results must identify their analysis.', severity: 'error' })
  } else if (options.expectedAnalysisId && result.analysisId !== options.expectedAnalysisId) {
    errors.push({ code: 'result-analysis-id-mismatch', message: `Result analysis ID "${result.analysisId}" does not match "${options.expectedAnalysisId}".`, severity: 'error' })
  }

  const supportedSections = new Set(options.schema?.sections ?? resultSections)
  for (const section of resultSections) {
    if (result[section] !== undefined && section !== 'warnings' && !supportedSections.has(section)) {
      errors.push({ code: 'undeclared-result-section', message: `Result section "${section}" is not declared by this analysis.`, severity: 'error' })
    }
  }

  if (result.summary !== undefined && typeof result.summary !== 'string') {
    errors.push({ code: 'invalid-result-summary', message: 'Result summary must be text.', severity: 'error' })
  }
  if (result.estimates !== undefined && validateArraySection(result.estimates, 'estimates', errors)) {
    result.estimates.forEach((estimate, index) => {
      if (!isRecord(estimate) || typeof estimate.id !== 'string' || typeof estimate.label !== 'string' || !isFiniteNumber(estimate.value)) {
        errors.push({ code: 'invalid-estimate', message: `Estimate at index ${index} requires an ID, label, and finite value.`, severity: 'error' })
      }
    })
  }
  if (result.testStatistic !== undefined) validateTestStatistic(result.testStatistic, errors)

  if (result.confidenceIntervals !== undefined && validateArraySection(result.confidenceIntervals, 'confidenceIntervals', errors)) {
    result.confidenceIntervals.forEach((interval, index) => validateConfidenceInterval(interval, errors, `confidenceIntervals[${index}]`))
  }
  if (result.effectSizes !== undefined && validateArraySection(result.effectSizes, 'effectSizes', errors)) {
    result.effectSizes.forEach((effect, index) => {
      if (!isRecord(effect) || typeof effect.name !== 'string' || !isFiniteNumber(effect.value)) {
        errors.push({ code: 'invalid-effect-size', message: `Effect size at index ${index} requires a name and finite value.`, severity: 'error' })
      }
    })
  }
  if (result.sampleSizes !== undefined && validateArraySection(result.sampleSizes, 'sampleSizes', errors)) {
    result.sampleSizes.forEach((sample, index) => {
      if (!isRecord(sample) || typeof sample.n !== 'number' || !Number.isInteger(sample.n) || sample.n < 0) {
        errors.push({ code: 'invalid-sample-size', message: `Sample size at index ${index} must be a non-negative integer.`, severity: 'error' })
      }
    })
  }
  if (result.coefficients !== undefined && validateArraySection(result.coefficients, 'coefficients', errors)) {
    result.coefficients.forEach((coefficient, index) => {
      if (!isRecord(coefficient) || typeof coefficient.term !== 'string' || !isFiniteNumber(coefficient.estimate)) {
        errors.push({ code: 'invalid-coefficient', message: `Coefficient at index ${index} requires a term and finite estimate.`, severity: 'error' })
        return
      }
      for (const key of ['standardError', 'statistic'] as const) {
        if (coefficient[key] !== undefined && !isFiniteNumber(coefficient[key])) {
          errors.push({ code: 'invalid-coefficient-value', message: `Coefficient field "${key}" must be finite.`, severity: 'error' })
        }
      }
      if (coefficient.pValue !== undefined && !isValidPValue(coefficient.pValue)) {
        errors.push({ code: 'invalid-p-value', message: 'Coefficient p-values must be finite values between 0 and 1.', severity: 'error' })
      }
      if (coefficient.pValueKind !== undefined && coefficient.pValueKind !== 'raw' && coefficient.pValueKind !== 'adjusted') {
        errors.push({ code: 'invalid-p-value-kind', message: 'Coefficient p-value kind must be raw or adjusted.', severity: 'error' })
      }
      if (coefficient.pValueKind === 'adjusted'
        && (typeof coefficient.pValueAdjustment !== 'string' || coefficient.pValueAdjustment.length === 0)) {
        errors.push({ code: 'missing-p-value-adjustment', message: 'Adjusted coefficient p-values must name their adjustment method.', severity: 'error' })
      }
      if (coefficient.confidenceInterval !== undefined) {
        validateConfidenceInterval(coefficient.confidenceInterval, errors, `coefficients[${index}].confidenceInterval`)
      }
    })
  }
  if (result.descriptiveSummaries !== undefined && validateArraySection(result.descriptiveSummaries, 'descriptiveSummaries', errors)) {
    result.descriptiveSummaries.forEach((summary, index) => {
      if (!isRecord(summary) || typeof summary.variable !== 'string' || typeof summary.n !== 'number' || !Number.isInteger(summary.n) || summary.n < 0) {
        errors.push({ code: 'invalid-descriptive-summary', message: `Descriptive summary at index ${index} requires a variable and non-negative integer sample size.`, severity: 'error' })
        return
      }
      for (const key of [
        'mean',
        'median',
        'variance',
        'standardDeviation',
        'minimum',
        'maximum',
        'range',
        'interquartileRange',
        'skewness',
        'kurtosis',
      ] as const) {
        if (summary[key] !== undefined && !isFiniteNumber(summary[key])) {
          errors.push({ code: 'invalid-descriptive-value', message: `Descriptive field "${key}" must be finite.`, severity: 'error' })
        }
      }
      for (const key of ['missingCount', 'excludedCount'] as const) {
        const count = summary[key]
        if (count !== undefined && (!isFiniteNumber(count) || !Number.isInteger(count) || count < 0)) {
          errors.push({ code: 'invalid-descriptive-count', message: `Descriptive field "${key}" must be a non-negative integer.`, severity: 'error' })
        }
      }
      if (summary.varianceKind !== undefined && summary.varianceKind !== 'sample' && summary.varianceKind !== 'population') {
        errors.push({ code: 'invalid-variance-kind', message: `Variance kind in summary ${index} must be sample or population.`, severity: 'error' })
      }
      if (summary.mode !== undefined) {
        const validModeValue = (value: unknown) => value === null
          || typeof value === 'string'
          || typeof value === 'boolean'
          || isFiniteNumber(value)
        if (Array.isArray(summary.mode) ? !summary.mode.every(validModeValue) : !validModeValue(summary.mode)) {
          errors.push({ code: 'invalid-descriptive-mode', message: `Mode in summary ${index} contains an invalid value.`, severity: 'error' })
        }
      }
      if (summary.quantiles !== undefined && Array.isArray(summary.quantiles)) {
        summary.quantiles.forEach((quantile, quantileIndex) => {
          if (!isRecord(quantile)
            || !isFiniteNumber(quantile.probability)
            || quantile.probability < 0
            || quantile.probability > 1
            || !isFiniteNumber(quantile.value)) {
            errors.push({ code: 'invalid-quantile', message: `Quantile at index ${quantileIndex} in summary ${index} is invalid.`, severity: 'error' })
          }
        })
      } else if (summary.quantiles !== undefined) {
        errors.push({ code: 'invalid-quantiles', message: `Quantiles in summary ${index} must be an array.`, severity: 'error' })
      }
    })
  }
  if (result.tables !== undefined && validateArraySection(result.tables, 'tables', errors)) {
    result.tables.forEach((table, tableIndex) => {
      if (!isRecord(table) || !Array.isArray(table.columns) || !Array.isArray(table.rows)) {
        errors.push({ code: 'invalid-result-table', message: `Result table at index ${tableIndex} requires columns and rows.`, severity: 'error' })
        return
      }
      const columnKeys = new Set<string>()
      for (const column of table.columns) {
        if (!isRecord(column) || typeof column.key !== 'string' || typeof column.label !== 'string' || columnKeys.has(column.key)) {
          errors.push({ code: 'invalid-result-table-column', message: `Result table ${tableIndex} has an invalid or duplicate column.`, severity: 'error' })
        } else {
          columnKeys.add(column.key)
        }
      }
      for (const row of table.rows) {
        if (!isRecord(row)) {
          errors.push({ code: 'invalid-result-table-row', message: `Result table ${tableIndex} contains a non-object row.`, severity: 'error' })
          continue
        }
        for (const [key, value] of Object.entries(row)) {
          if (!columnKeys.has(key)
            || !(value === null || typeof value === 'string' || typeof value === 'boolean' || isFiniteNumber(value))) {
            errors.push({ code: 'invalid-result-table-cell', message: `Result table ${tableIndex} contains an invalid cell for "${key}".`, severity: 'error' })
          }
        }
      }
    })
  }
  if (result.diagnostics !== undefined && validateArraySection(result.diagnostics, 'diagnostics', errors)) {
    result.diagnostics.forEach((diagnostic, index) => {
      if (!isRecord(diagnostic)
        || typeof diagnostic.id !== 'string'
        || typeof diagnostic.label !== 'string'
        || !['scatter', 'histogram', 'qq-plot', 'regression-line'].includes(String(diagnostic.kind))
        || !Array.isArray(diagnostic.x)
        || !diagnostic.x.every(isFiniteNumber)) {
        errors.push({ code: 'invalid-result-diagnostic', message: `Diagnostic at index ${index} requires an ID, label, supported kind, and finite x values.`, severity: 'error' })
        return
      }
      if (diagnostic.kind === 'histogram') {
        if (diagnostic.y !== undefined) {
          errors.push({ code: 'invalid-result-diagnostic-values', message: `Histogram diagnostic ${index} must not include y values.`, severity: 'error' })
        }
        return
      }
      if (!Array.isArray(diagnostic.y)
        || !diagnostic.y.every(isFiniteNumber)
        || diagnostic.x.length !== diagnostic.y.length
        || (diagnostic.kind === 'regression-line' && diagnostic.x.length < 2)) {
        errors.push({ code: 'invalid-result-diagnostic-values', message: `Diagnostic at index ${index} requires equally sized finite x and y values.`, severity: 'error' })
      }
    })
  }
  if (result.assumptionChecks !== undefined && validateArraySection(result.assumptionChecks, 'assumptionChecks', errors)) {
    const statuses = new Set(['passed', 'warning', 'failed', 'not-tested'])
    result.assumptionChecks.forEach((check, index) => {
      if (!isRecord(check) || typeof check.id !== 'string' || typeof check.label !== 'string' || !statuses.has(String(check.status))) {
        errors.push({ code: 'invalid-assumption-check', message: `Assumption check at index ${index} is invalid.`, severity: 'error' })
      }
    })
  }
  if (result.warnings !== undefined && validateArraySection(result.warnings, 'warnings', errors)) {
    result.warnings.forEach((warning, index) => {
      if (!isRecord(warning) || typeof warning.code !== 'string' || typeof warning.message !== 'string' || warning.severity !== 'warning') {
        errors.push({ code: 'invalid-result-warning', message: `Warning at index ${index} must include a code, message, and warning severity.`, severity: 'error' })
      }
    })
  }
  if (result.metadata !== undefined && !isRecord(result.metadata)) {
    errors.push({ code: 'invalid-result-metadata', message: 'Result metadata must be an object.', severity: 'error' })
  } else if (isRecord(result.metadata)) {
    for (const [key, value] of Object.entries(result.metadata)) {
      if (!(value === null || typeof value === 'string' || typeof value === 'boolean' || isFiniteNumber(value))) {
        errors.push({ code: 'invalid-result-metadata-value', message: `Result metadata "${key}" must be a finite primitive value.`, severity: 'error' })
      }
    }
  }

  return createAnalysisValidationResult(errors, warnings)
}
