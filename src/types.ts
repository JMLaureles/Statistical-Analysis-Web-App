export type DataType = 'number' | 'category' | 'text'
export type FilterOperator = 'contains' | 'equals' | 'gt' | 'lt'

export interface DataFilter {
  field: string
  operator: FilterOperator
  value: string
}

export interface Variable {
  name: string
  type: DataType
  typeOverride?: boolean
  missing: number
  unique: number
}

export interface Dataset {
  name: string
  rows: Record<string, unknown>[]
  variables: Variable[]
  sourceRowNumbers: number[]
}

