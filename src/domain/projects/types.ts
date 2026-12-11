import type { AnalysisResult } from '../../analysis/types'
import type { Dataset } from '../../types'
import type { TransformationStep } from '../transformations/types'

export const CURRENT_PROJECT_SCHEMA_VERSION = 1 as const

export interface DataSource {
  id: string
  name: string
  kind: 'csv' | 'excel' | 'clipboard' | 'sample' | 'generated'
  importedAt: string
}

export interface DatasetSnapshot {
  id: string
  dataset: Dataset
  sourceId: string
  createdAt: string
}

export interface SqlQuery {
  id: string
  name: string
  sql: string
  createdAt: string
  updatedAt: string
}

export interface AnalysisRun {
  id: string
  analysisId: string
  datasetSnapshotId: string
  createdAt: string
  result: AnalysisResult
}

export interface DashboardDocument {
  id: string
  title: string
  description?: string
  layout: readonly DashboardLayoutItem[]
}

export interface DashboardLayoutItem {
  id: string
  widget: DashboardWidget
  x: number
  y: number
  width: number
  height: number
}

export type DashboardWidget =
  | { type: 'kpi'; title: string; value: number | string; sourceId?: string }
  | { type: 'chart'; title: string; sourceId: string; chartType: string; configuration: Readonly<Record<string, unknown>> }
  | { type: 'table'; title: string; sourceId: string }
  | { type: 'sql'; title: string; sql: string; queryId?: string }
  | { type: 'text'; title?: string; markdown: string }
  | { type: 'analysis'; title: string; analysisRunId: string }

export type ReportSection =
  | { type: 'heading'; text: string }
  | { type: 'text'; markdown: string }
  | { type: 'chart'; chartId: string }
  | { type: 'table'; tableId: string }
  | { type: 'analysis'; analysisRunId: string }
  | { type: 'insight'; finding: string; recommendation?: string }

export interface ReportDocument {
  id: string
  title: string
  author?: string
  sections: readonly ReportSection[]
}

export interface CaseStudyProgress {
  caseStudyId: string
  completedStepIds: readonly string[]
  notes: Readonly<Record<string, string>>
}

export interface ProjectPreferences {
  theme: 'light' | 'dark' | 'system'
  reducedMotion: boolean
}

export interface ProjectDocument {
  schemaVersion: typeof CURRENT_PROJECT_SCHEMA_VERSION
  id: string
  name: string
  description?: string
  createdAt: string
  updatedAt: string
  caseStudy?: CaseStudyProgress
  sources: readonly DataSource[]
  datasets: readonly DatasetSnapshot[]
  transformations: readonly TransformationStep[]
  queries: readonly SqlQuery[]
  analyses: readonly AnalysisRun[]
  dashboards: readonly DashboardDocument[]
  reports: readonly ReportDocument[]
  preferences: ProjectPreferences
}

