import type { DataType, Dataset } from '../types'

export const ANALYSIS_CATEGORIES = [
  'descriptive',
  'correlation',
  'regression',
  'group-comparison',
  'categorical',
  'distribution',
  'reliability',
  'other',
] as const

export type AnalysisCategory = typeof ANALYSIS_CATEGORIES[number]

export const VISUALIZATION_TYPES = [
  'table',
  'scatter',
  'line',
  'bar',
  'histogram',
  'box-plot',
  'violin-plot',
  'heatmap',
  'qq-plot',
  'residual-plot',
] as const

export type AnalysisVisualizationType = typeof VISUALIZATION_TYPES[number]
export type AnalysisParameterValue = string | number | boolean

export interface AnalysisVariableRequirement {
  key: string
  label: string
  acceptedTypes: readonly DataType[]
  minCount: number
  maxCount?: number
}

export interface AnalysisParameterDefinition {
  key: string
  label: string
  type: 'number' | 'string' | 'boolean' | 'select'
  required?: boolean
  defaultValue?: AnalysisParameterValue
  min?: number
  max?: number
  options?: readonly string[]
}

export type AnalysisResultSection =
  | 'summary'
  | 'estimates'
  | 'testStatistic'
  | 'confidenceIntervals'
  | 'effectSizes'
  | 'sampleSizes'
  | 'coefficients'
  | 'descriptiveSummaries'
  | 'tables'
  | 'diagnostics'
  | 'assumptionChecks'
  | 'metadata'
  | 'warnings'

export interface AnalysisResultSchema {
  sections: readonly AnalysisResultSection[]
}

export interface AnalysisInput {
  dataset: Dataset
  variables: Readonly<Record<string, readonly string[]>>
  parameters?: Readonly<Record<string, AnalysisParameterValue>>
  rowIndices?: readonly number[]
}

export interface AnalysisIssue {
  code: string
  message: string
  severity: 'error' | 'warning'
  field?: string
  variable?: string
  rowIndex?: number
}

export interface AnalysisValidationResult {
  valid: boolean
  errors: readonly AnalysisIssue[]
  warnings: readonly AnalysisIssue[]
  completeCaseRowIndices?: readonly number[]
  missingObservationCount?: number
}

export interface AnalysisEstimate {
  id: string
  label: string
  value: number
  unit?: string
}

export interface AnalysisTestStatistic {
  name: string
  value: number | null
  limit?: 'positive-infinity' | 'negative-infinity'
  pValue?: number
  pValueKind?: 'raw' | 'adjusted'
  pValueAdjustment?: string
  degreesOfFreedom?: number | { numerator: number; denominator: number }
}

export interface AnalysisConfidenceInterval {
  estimateId: string
  lower: number
  upper: number
  level: number
}

export interface AnalysisEffectSize {
  name: string
  value: number
  interpretation?: string
}

export interface AnalysisSampleSize {
  group?: string
  n: number
}

export interface AnalysisCoefficient {
  term: string
  estimate: number
  standardError?: number
  statistic?: number
  pValue?: number
  pValueKind?: 'raw' | 'adjusted'
  pValueAdjustment?: string
  confidenceInterval?: AnalysisConfidenceInterval
}

export type AnalysisTableValue = string | number | boolean | null

export interface AnalysisDescriptiveSummary {
  variable: string
  n: number
  missingCount?: number
  excludedCount?: number
  mean?: number
  median?: number
  mode?: AnalysisTableValue | readonly AnalysisTableValue[]
  variance?: number
  varianceKind?: 'sample' | 'population'
  standardDeviation?: number
  minimum?: number
  maximum?: number
  range?: number
  interquartileRange?: number
  skewness?: number
  kurtosis?: number
  quantiles?: readonly { probability: number; value: number }[]
}

export interface AnalysisResultTable {
  columns: readonly { key: string; label: string }[]
  rows: readonly Readonly<Record<string, AnalysisTableValue>>[]
}

export interface AnalysisDiagnosticData {
  id: string
  label: string
  kind: 'scatter' | 'histogram' | 'qq-plot' | 'regression-line'
  x: number[]
  y?: number[]
}

export interface AnalysisAssumptionCheck {
  id: string
  label: string
  status: 'passed' | 'warning' | 'failed' | 'not-tested'
  detail?: string
}

export interface AnalysisResult {
  schemaVersion: 1
  analysisId: string
  summary?: string
  estimates?: readonly AnalysisEstimate[]
  testStatistic?: AnalysisTestStatistic
  confidenceIntervals?: readonly AnalysisConfidenceInterval[]
  effectSizes?: readonly AnalysisEffectSize[]
  sampleSizes?: readonly AnalysisSampleSize[]
  coefficients?: readonly AnalysisCoefficient[]
  descriptiveSummaries?: readonly AnalysisDescriptiveSummary[]
  tables?: readonly AnalysisResultTable[]
  diagnostics?: readonly AnalysisDiagnosticData[]
  assumptionChecks?: readonly AnalysisAssumptionCheck[]
  warnings?: readonly AnalysisIssue[]
  metadata?: Readonly<Record<string, string | number | boolean | null>>
}

export type AnalysisInputValidator = (
  input: AnalysisInput,
  definition: AnalysisDefinition,
  baseValidation?: AnalysisValidationResult,
) => AnalysisValidationResult

export interface AnalysisComputationContext {
  completeCaseRowIndices: readonly number[]
  missingObservationCount: number
}

export type AnalysisComputation = (
  input: AnalysisInput,
  context: AnalysisComputationContext,
) => AnalysisResult

export interface AnalysisDefinition {
  id: string
  name: string
  description: string
  category: AnalysisCategory
  requiredVariableCount: number
  minimumSampleSize?: number
  variableRequirements: readonly AnalysisVariableRequirement[]
  parameters?: readonly AnalysisParameterDefinition[]
  validateInput: AnalysisInputValidator
  compute: AnalysisComputation
  resultSchema: AnalysisResultSchema
  visualizations: readonly AnalysisVisualizationType[]
}

export type AnalysisDefinitionInput = Omit<AnalysisDefinition, 'validateInput'> & {
  validateInput?: AnalysisInputValidator
}
