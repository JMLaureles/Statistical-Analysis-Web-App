import type { DataFilter, DataType } from '../../types'

export type TransformationType =
  | 'rename-column'
  | 'change-type'
  | 'fill-missing'
  | 'replace-values'
  | 'remove-duplicates'
  | 'filter-rows'
  | 'remove-columns'
  | 'drop-missing-rows'
  | 'trim-text'
  | 'normalize-category'
  | 'calculate-column'
  | 'normalize-category'
  | 'flag-outliers'

export interface TransformationStep {
  id: string
  type: TransformationType
  label: string
  parameters: Readonly<Record<string, unknown>>
  enabled: boolean
  createdAt: string
}

export interface RenameColumnParameters {
  column: string
  newName: string
}

export interface ChangeTypeParameters {
  column: string
  dataType: DataType
}

export interface FillMissingParameters {
  column: string
  strategy: 'value' | 'mean' | 'median' | 'mode'
  value?: unknown
}

export interface ReplaceValuesParameters {
  column: string
  fromValue: unknown
  toValue: unknown
}

export interface RemoveDuplicatesParameters {
  columns: string[]
}

export interface FilterRowsParameters {
  filter: DataFilter
}

export interface TransformationResult {
  affectedRows: number
  affectedColumns: string[]
  warnings: string[]
}

