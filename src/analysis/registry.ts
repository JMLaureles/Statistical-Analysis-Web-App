import { AnalysisInputError, AnalysisRegistryError, AnalysisResultError } from './errors'
import { validateAnalysisResult } from './results'
import { ANALYSIS_CATEGORIES, VISUALIZATION_TYPES } from './types'
import type { DataType } from '../types'
import type {
  AnalysisDefinition,
  AnalysisDefinitionInput,
  AnalysisInputValidator,
  AnalysisIssue,
  AnalysisParameterValue,
  AnalysisValidationResult,
  AnalysisCategory,
} from './types'
import {
  createAnalysisValidationResult,
  isAnalysisParameterValueValid,
  validateAnalysisInput,
} from './validation'

const dataTypes = new Set<DataType>(['number', 'category', 'text'])
const resultSections = new Set([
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
])

function isOneOf<T extends string>(value: string, values: readonly T[]): value is T {
  return values.some((item) => item === value)
}

function validateDefinition(definition: AnalysisDefinitionInput): readonly string[] {
  const errors: string[] = []
  if (!definition.id.trim()) errors.push('Analysis ID must not be empty.')
  if (!definition.name.trim()) errors.push('Analysis name must not be empty.')
  if (!definition.description.trim()) errors.push('Analysis description must not be empty.')
  if (!isOneOf(definition.category, ANALYSIS_CATEGORIES)) errors.push(`Analysis category "${definition.category}" is not supported.`)
  if (!Number.isInteger(definition.requiredVariableCount) || definition.requiredVariableCount < 0) {
    errors.push('Required variable count must be a non-negative integer.')
  }
  if (definition.minimumSampleSize !== undefined
    && (!Number.isInteger(definition.minimumSampleSize) || definition.minimumSampleSize < 1)) {
    errors.push('Minimum sample size must be a positive integer.')
  }
  if (!Array.isArray(definition.variableRequirements)) {
    errors.push('Variable requirements must be an array.')
  } else {
    const requirementKeys = new Set<string>()
    let minimumVariableCount = 0
    for (const requirement of definition.variableRequirements) {
      if (!requirement.key.trim() || requirementKeys.has(requirement.key)) {
        errors.push(`Variable requirement key "${requirement.key}" is empty or duplicated.`)
      }
      requirementKeys.add(requirement.key)
      if (!requirement.label.trim()) errors.push(`Variable requirement "${requirement.key}" must have a label.`)
      if (!Number.isInteger(requirement.minCount) || requirement.minCount < 0) {
        errors.push(`Variable requirement "${requirement.key}" has an invalid minimum count.`)
      } else {
        minimumVariableCount += requirement.minCount
      }
      if (requirement.maxCount !== undefined
        && (!Number.isInteger(requirement.maxCount) || requirement.maxCount < requirement.minCount)) {
        errors.push(`Variable requirement "${requirement.key}" has an invalid maximum count.`)
      }
      if (requirement.acceptedTypes.length === 0 || requirement.acceptedTypes.some((type: DataType) => !dataTypes.has(type))) {
        errors.push(`Variable requirement "${requirement.key}" must specify supported variable types.`)
      }
    }
    if (minimumVariableCount !== definition.requiredVariableCount) {
      errors.push(`Required variable count (${definition.requiredVariableCount}) must match the sum of requirement minimums (${minimumVariableCount}).`)
    }
  }

  const parameterKeys = new Set<string>()
  for (const parameter of definition.parameters ?? []) {
    if (!parameter.key.trim() || parameterKeys.has(parameter.key)) {
      errors.push(`Parameter key "${parameter.key}" is empty or duplicated.`)
    }
    parameterKeys.add(parameter.key)
    if (!parameter.label.trim()) errors.push(`Parameter "${parameter.key}" must have a label.`)
    if (parameter.min !== undefined && parameter.max !== undefined && parameter.min > parameter.max) {
      errors.push(`Parameter "${parameter.key}" has a minimum greater than its maximum.`)
    }
    if (parameter.type !== 'number' && (parameter.min !== undefined || parameter.max !== undefined)) {
      errors.push(`Only number parameters may declare bounds ("${parameter.key}").`)
    }
    if (parameter.type === 'select' && (!parameter.options || parameter.options.length === 0)) {
      errors.push(`Select parameter "${parameter.key}" must declare options.`)
    }
    if (parameter.type !== 'select' && parameter.options !== undefined) {
      errors.push(`Only select parameters may declare options ("${parameter.key}").`)
    }
    if (parameter.options && new Set(parameter.options).size !== parameter.options.length) {
      errors.push(`Parameter "${parameter.key}" has duplicate options.`)
    }
    if (parameter.defaultValue !== undefined && !isAnalysisParameterValueValid(parameter.defaultValue, parameter)) {
      errors.push(`Parameter "${parameter.key}" has an invalid default value.`)
    }
  }

  if (definition.validateInput !== undefined && typeof definition.validateInput !== 'function') {
    errors.push('Input validator must be a function.')
  }
  if (typeof definition.compute !== 'function') errors.push('Analysis computation must be a function.')
  if (!definition.resultSchema || !Array.isArray(definition.resultSchema.sections)) {
    errors.push('Analysis result schema must declare supported sections.')
  } else {
    const sections = new Set<string>()
    for (const section of definition.resultSchema.sections) {
      if (!resultSections.has(section) || sections.has(section)) {
        errors.push(`Result section "${section}" is unsupported or duplicated.`)
      }
      sections.add(section)
    }
    if (sections.size === 0) errors.push('Analysis result schema must support at least one result section.')
  }
  if (!Array.isArray(definition.visualizations) || definition.visualizations.length === 0) {
    errors.push('Analysis must declare at least one supported visualization type.')
  } else {
    const visualizations = new Set<string>()
    for (const visualization of definition.visualizations) {
      if (!isOneOf(visualization, VISUALIZATION_TYPES) || visualizations.has(visualization)) {
        errors.push(`Visualization type "${visualization}" is unsupported or duplicated.`)
      }
      visualizations.add(visualization)
    }
  }
  return errors
}

function mergeValidationResults(
  base: AnalysisValidationResult,
  additional: AnalysisValidationResult,
): AnalysisValidationResult {
  return createAnalysisValidationResult(
    [...base.errors, ...additional.errors],
    [...base.warnings, ...additional.warnings],
    {
      completeCaseRowIndices: base.completeCaseRowIndices,
      missingObservationCount: base.missingObservationCount,
    },
  )
}

export class AnalysisRegistry {
  private readonly definitions = new Map<string, AnalysisDefinition>()

  register(definition: AnalysisDefinitionInput): AnalysisDefinition {
    if (typeof definition.id === 'string' && this.definitions.has(definition.id)) {
      throw new AnalysisRegistryError('duplicate-analysis-id', `Analysis "${definition.id}" is already registered.`)
    }
    const definitionErrors = validateDefinition(definition)
    if (definitionErrors.length > 0) {
      throw new AnalysisRegistryError('invalid-analysis-definition', definitionErrors.join(' '))
    }

    const additionalValidator = definition.validateInput
    const validateInput: AnalysisInputValidator = (input, registeredDefinition) => {
      const base = validateAnalysisInput(input, registeredDefinition)
      return additionalValidator
        ? mergeValidationResults(base, additionalValidator(input, registeredDefinition, base))
        : base
    }
    const registeredDefinition: AnalysisDefinition = { ...definition, validateInput }
    this.definitions.set(registeredDefinition.id, registeredDefinition)
    return registeredDefinition
  }

  get(id: string): AnalysisDefinition | undefined {
    return this.definitions.get(id)
  }

  require(id: string): AnalysisDefinition {
    const definition = this.get(id)
    if (!definition) {
      throw new AnalysisRegistryError('analysis-not-found', `Analysis "${id}" is not registered.`)
    }
    return definition
  }

  has(id: string): boolean {
    return this.definitions.has(id)
  }

  list(category?: AnalysisCategory): readonly AnalysisDefinition[] {
    const definitions = [...this.definitions.values()]
    return category ? definitions.filter((definition) => definition.category === category) : definitions
  }

  execute(id: string, input: Parameters<AnalysisDefinition['compute']>[0]): ReturnType<AnalysisDefinition['compute']> {
    const definition = this.require(id)
    const parameters: Record<string, AnalysisParameterValue> = { ...(input.parameters ?? {}) }
    let hasDefaultedParameter = false
    for (const parameter of definition.parameters ?? []) {
      if (!Object.prototype.hasOwnProperty.call(parameters, parameter.key) && parameter.defaultValue !== undefined) {
        parameters[parameter.key] = parameter.defaultValue
        hasDefaultedParameter = true
      }
    }
    const normalizedInput = hasDefaultedParameter ? { ...input, parameters } : input
    const validation = definition.validateInput(normalizedInput, definition)
    if (!validation.valid || validation.errors.length > 0) {
      throw new AnalysisInputError(validation)
    }

    const result = definition.compute(normalizedInput, {
      completeCaseRowIndices: validation.completeCaseRowIndices ?? [],
      missingObservationCount: validation.missingObservationCount ?? 0,
    })
    const resultValidation = validateAnalysisResult(result, {
      expectedAnalysisId: definition.id,
      schema: definition.resultSchema,
    })
    if (!resultValidation.valid || resultValidation.errors.length > 0) {
      throw new AnalysisResultError(resultValidation)
    }

    const warnings: readonly AnalysisIssue[] = [...validation.warnings, ...(result.warnings ?? [])]
    return warnings.length > 0 ? { ...result, warnings } : result
  }
}

export const analysisRegistry = new AnalysisRegistry()
