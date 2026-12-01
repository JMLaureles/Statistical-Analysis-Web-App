import { isMissing } from '../utils/values'
import type {
  AnalysisDefinition,
  AnalysisInput,
  AnalysisIssue,
  AnalysisValidationResult,
} from './types'

export function createAnalysisValidationResult(
  errors: readonly AnalysisIssue[] = [],
  warnings: readonly AnalysisIssue[] = [],
  context?: Pick<AnalysisValidationResult, 'completeCaseRowIndices' | 'missingObservationCount'>,
): AnalysisValidationResult {
  return { valid: errors.length === 0, errors, warnings, ...context }
}

export function getCompleteCaseRowIndices(
  dataset: AnalysisInput['dataset'],
  variableNames: readonly string[],
  rowIndices?: readonly number[],
): number[] {
  const completeRows: number[] = []
  const includesAllRows = rowIndices === undefined
  const rowCount = includesAllRows ? dataset.rows.length : rowIndices.length

  for (let position = 0; position < rowCount; position += 1) {
    const rowIndex = includesAllRows ? position : rowIndices[position]
    if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= dataset.rows.length) continue
    const row = dataset.rows[rowIndex]
    if (variableNames.every((name) => !isMissing(row[name]))) completeRows.push(rowIndex)
  }

  return completeRows
}

export function isAnalysisParameterValueValid(
  value: unknown,
  parameter: NonNullable<AnalysisDefinition['parameters']>[number],
): boolean {
  switch (parameter.type) {
    case 'number':
      return typeof value === 'number'
        && Number.isFinite(value)
        && (parameter.min === undefined || value >= parameter.min)
        && (parameter.max === undefined || value <= parameter.max)
    case 'boolean':
      return typeof value === 'boolean'
    case 'select':
      return typeof value === 'string' && (parameter.options ?? []).includes(value)
    case 'string':
      return typeof value === 'string'
  }
}

export function validateAnalysisInput(
  input: AnalysisInput,
  definition: AnalysisDefinition,
): AnalysisValidationResult {
  const errors: AnalysisIssue[] = []
  const warnings: AnalysisIssue[] = []
  const addError = (code: string, message: string, extra: Partial<AnalysisIssue> = {}) => {
    errors.push({ code, message, severity: 'error', ...extra })
  }
  const addWarning = (code: string, message: string, extra: Partial<AnalysisIssue> = {}) => {
    warnings.push({ code, message, severity: 'warning', ...extra })
  }

  if (!input.dataset || !Array.isArray(input.dataset.rows) || !Array.isArray(input.dataset.variables)) {
    addError('invalid-dataset', 'A dataset with rows and variable metadata is required.', { field: 'dataset' })
    return createAnalysisValidationResult(errors, warnings)
  }

  const variableByName = new Map<string, AnalysisInput['dataset']['variables'][number]>()
  for (const variable of input.dataset.variables) {
    if (variableByName.has(variable.name)) {
      addError('duplicate-dataset-variable', `Dataset variable "${variable.name}" is ambiguous.`, { variable: variable.name })
    } else {
      variableByName.set(variable.name, variable)
    }
  }

  const requirements = new Map(definition.variableRequirements.map((requirement) => [requirement.key, requirement]))
  const selections = input.variables && typeof input.variables === 'object' ? input.variables : {}
  const selectedVariableNames = new Set<string>()
  let selectedVariableCount = 0

  for (const key of Object.keys(selections)) {
    if (!requirements.has(key)) {
      addError('unknown-variable-role', `Variable role "${key}" is not supported.`, { field: `variables.${key}` })
    }
  }

  for (const requirement of definition.variableRequirements) {
    const selected = selections[requirement.key] ?? []
    if (!Array.isArray(selected)) {
      addError('invalid-variable-selection', `Selections for "${requirement.label}" must be an array.`, { field: `variables.${requirement.key}` })
      continue
    }
    if (selected.length < requirement.minCount) {
      addError('too-few-variables', `"${requirement.label}" requires at least ${requirement.minCount} variable(s).`, { field: `variables.${requirement.key}` })
    }
    if (requirement.maxCount !== undefined && selected.length > requirement.maxCount) {
      addError('too-many-variables', `"${requirement.label}" accepts at most ${requirement.maxCount} variable(s).`, { field: `variables.${requirement.key}` })
    }

    const selectedInRole = new Set<string>()
    for (const name of selected) {
      selectedVariableCount += 1
      if (typeof name !== 'string' || name.length === 0) {
        addError('invalid-variable-name', `Selections for "${requirement.label}" must contain variable names.`, { field: `variables.${requirement.key}` })
        continue
      }
      if (selectedInRole.has(name)) {
        addError('duplicate-variable-selection', `Variable "${name}" is selected more than once for "${requirement.label}".`, { field: `variables.${requirement.key}`, variable: name })
        continue
      }
      selectedInRole.add(name)

      const variable = variableByName.get(name)
      if (!variable) {
        addError('unknown-variable', `Variable "${name}" does not exist in the dataset.`, { field: `variables.${requirement.key}`, variable: name })
        continue
      }
      selectedVariableNames.add(name)
      if (!requirement.acceptedTypes.includes(variable.type)) {
        addError('incompatible-variable-type', `"${name}" has type "${variable.type}", which is not accepted for "${requirement.label}".`, { field: `variables.${requirement.key}`, variable: name })
      }
    }
  }

  if (selectedVariableCount < definition.requiredVariableCount) {
    addError('too-few-variables', `This analysis requires at least ${definition.requiredVariableCount} variable(s).`, { field: 'variables' })
  }

  let candidateRowIndices: number[] | undefined
  if (input.rowIndices !== undefined) {
    candidateRowIndices = []
    const seenRows = new Set<number>()
    for (const rowIndex of input.rowIndices) {
      if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= input.dataset.rows.length) {
        addError('invalid-row-index', `Row index ${rowIndex} is outside the dataset.`, { field: 'rowIndices', rowIndex })
      } else if (seenRows.has(rowIndex)) {
        addError('duplicate-row-index', `Row index ${rowIndex} is selected more than once.`, { field: 'rowIndices', rowIndex })
      } else {
        seenRows.add(rowIndex)
        candidateRowIndices.push(rowIndex)
      }
    }
  }

  let completeCaseRowIndices: number[] = []
  let missingObservationCount = 0
  if (selectedVariableNames.size > 0) {
    let rowsWithMissingValues = 0
    completeCaseRowIndices = []
    const invalidNumericCounts = new Map<string, { count: number; firstRowIndex: number }>()
    const numericVariables = new Set([...selectedVariableNames].filter((name) => variableByName.get(name)?.type === 'number'))
    const candidateRowCount = candidateRowIndices?.length ?? input.dataset.rows.length
    for (let position = 0; position < candidateRowCount; position += 1) {
      const rowIndex = candidateRowIndices === undefined ? position : candidateRowIndices[position]
      const row = input.dataset.rows[rowIndex]
      let rowHasMissingValue = false
      let rowHasInvalidValue = false
      for (const name of selectedVariableNames) {
        const value = row[name]
        if (isMissing(value)) {
          rowHasMissingValue = true
          continue
        }
        if (numericVariables.has(name) && (typeof value !== 'number' || !Number.isFinite(value))) {
          rowHasInvalidValue = true
          const previous = invalidNumericCounts.get(name)
          invalidNumericCounts.set(name, {
            count: (previous?.count ?? 0) + 1,
            firstRowIndex: previous?.firstRowIndex ?? rowIndex,
          })
        }
      }
      if (rowHasMissingValue) rowsWithMissingValues += 1
      if (!rowHasMissingValue && !rowHasInvalidValue) completeCaseRowIndices.push(rowIndex)
    }
    missingObservationCount = rowsWithMissingValues
    for (const [name, invalid] of invalidNumericCounts) {
      addError(
        'invalid-numeric-value',
        `Variable "${name}" contains ${invalid.count} non-finite or non-numeric value(s); the first is at row ${invalid.firstRowIndex + 1}.`,
        { variable: name, rowIndex: invalid.firstRowIndex },
      )
    }
    if (completeCaseRowIndices.length === 0) {
      addError('no-complete-observations', 'No complete observations remain for the selected variables.', { field: 'variables' })
    }
    if (definition.minimumSampleSize !== undefined && completeCaseRowIndices.length < definition.minimumSampleSize) {
      addError(
        'insufficient-sample-size',
        `At least ${definition.minimumSampleSize} complete observation(s) are required; ${completeCaseRowIndices.length} remain.`,
        { field: 'rowIndices' },
      )
    }
    if (rowsWithMissingValues > 0) {
      addWarning(
        'missing-observations-excluded',
        `${rowsWithMissingValues} observation(s) contain missing selected values and will be excluded using complete-case handling.`,
        { field: 'variables' },
      )
    }
  }

  const parameterDefinitions = definition.parameters ?? []
  const parameterByKey = new Map(parameterDefinitions.map((parameter) => [parameter.key, parameter]))
  const parameters = input.parameters && typeof input.parameters === 'object' ? input.parameters : {}
  for (const key of Object.keys(parameters)) {
    if (!parameterByKey.has(key)) {
      addError('unknown-parameter', `Parameter "${key}" is not supported.`, { field: `parameters.${key}` })
    }
  }
  for (const parameter of parameterDefinitions) {
    const hasValue = Object.prototype.hasOwnProperty.call(parameters, parameter.key)
    if (!hasValue) {
      if (parameter.required && parameter.defaultValue === undefined) {
        addError('missing-parameter', `Parameter "${parameter.label}" is required.`, { field: `parameters.${parameter.key}` })
      }
      continue
    }
    if (!isAnalysisParameterValueValid(parameters[parameter.key], parameter)) {
      addError('invalid-parameter', `Parameter "${parameter.label}" has an invalid value.`, { field: `parameters.${parameter.key}` })
    }
  }

  return createAnalysisValidationResult(errors, warnings, {
    completeCaseRowIndices,
    missingObservationCount,
  })
}
