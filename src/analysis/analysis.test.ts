import { describe, expect, it } from 'vitest'
import type { Dataset } from '../types'
import { AnalysisInputError, AnalysisRegistryError, AnalysisResultError } from './errors'
import { AnalysisRegistry } from './registry'
import { validateAnalysisResult } from './results'
import { getCompleteCaseRowIndices } from './validation'
import type { AnalysisDefinitionInput, AnalysisInput } from './types'

function createDataset(): Dataset {
  return {
    name: 'fixture',
    variables: [
      { name: 'score', type: 'number', missing: 1, unique: 2 },
      { name: 'group', type: 'category', missing: 0, unique: 2 },
    ],
    rows: [
      { score: 2, group: 'A' },
      { score: null, group: 'B' },
      { score: 4, group: 'A' },
    ],
    sourceRowNumbers: [1, 2, 3],
  }
}

function createDefinition(overrides: Partial<AnalysisDefinitionInput> = {}): AnalysisDefinitionInput {
  return {
    id: 'fixture.summary',
    name: 'Fixture summary',
    description: 'A non-computational registry fixture.',
    category: 'descriptive',
    requiredVariableCount: 1,
    variableRequirements: [
      { key: 'values', label: 'Values', acceptedTypes: ['number'], minCount: 1, maxCount: 1 },
    ],
    compute: () => {
      throw new Error('Fixture computation should not be called.')
    },
    resultSchema: { sections: ['summary'] },
    visualizations: ['table'],
    ...overrides,
  }
}

function createInput(variables: AnalysisInput['variables'] = { values: ['score'] }): AnalysisInput {
  return { dataset: createDataset(), variables }
}

describe('statistical analysis architecture', () => {
  it('registers definitions and supports lookup and category filtering', () => {
    const registry = new AnalysisRegistry()
    const definition = registry.register(createDefinition())

    expect(registry.get(definition.id)).toBe(definition)
    expect(registry.has(definition.id)).toBe(true)
    expect(registry.require(definition.id)).toBe(definition)
    expect(registry.list('descriptive')).toEqual([definition])
    expect(registry.list('correlation')).toEqual([])
  })

  it('rejects duplicate IDs and invalid requirement metadata', () => {
    const registry = new AnalysisRegistry()
    registry.register(createDefinition())

    expect(() => registry.register(createDefinition()))
      .toThrow(expect.objectContaining({ code: 'duplicate-analysis-id' }))
    expect(() => new AnalysisRegistry().register(createDefinition({ requiredVariableCount: 2 })))
      .toThrow(expect.objectContaining({ code: 'invalid-analysis-definition' }))
  })

  it('validates variable compatibility and reports missing observations', () => {
    const registry = new AnalysisRegistry()
    const definition = registry.register(createDefinition())
    const compatible = definition.validateInput(createInput(), definition)
    const incompatible = definition.validateInput(createInput({ values: ['group'] }), definition)

    expect(compatible.valid).toBe(true)
    expect(compatible.warnings).toEqual([
      expect.objectContaining({ code: 'missing-observations-excluded', severity: 'warning' }),
    ])
    expect(compatible.completeCaseRowIndices).toEqual([0, 2])
    expect(compatible.missingObservationCount).toBe(1)
    expect(incompatible.errors).toEqual([
      expect.objectContaining({ code: 'incompatible-variable-type', variable: 'group' }),
    ])
    expect(getCompleteCaseRowIndices(createDataset(), ['score'])).toEqual([0, 2])
  })

  it('enforces an analysis-specific minimum sample size', () => {
    const registry = new AnalysisRegistry()
    const definition = registry.register(createDefinition({ minimumSampleSize: 3 }))
    const validation = definition.validateInput(createInput(), definition)

    expect(validation.errors).toEqual([
      expect.objectContaining({ code: 'insufficient-sample-size' }),
    ])
    expect(validation.warnings).toEqual([
      expect.objectContaining({ code: 'missing-observations-excluded' }),
    ])
  })

  it('rejects unknown variables, invalid numeric data, and invalid row selections', () => {
    const registry = new AnalysisRegistry()
    const definition = registry.register(createDefinition())
    const unknownVariable = definition.validateInput(createInput({ values: ['unknown'] }), definition)
    const invalidNumericDataset = createDataset()
    invalidNumericDataset.rows[0].score = Number.POSITIVE_INFINITY
    const invalidNumeric = definition.validateInput({
      dataset: invalidNumericDataset,
      variables: { values: ['score'] },
    }, definition)
    const invalidRows = definition.validateInput({ ...createInput(), rowIndices: [1, 1, 9] }, definition)

    expect(unknownVariable.errors).toEqual([
      expect.objectContaining({ code: 'unknown-variable', variable: 'unknown' }),
    ])
    expect(invalidNumeric.errors).toEqual([
      expect.objectContaining({ code: 'invalid-numeric-value', rowIndex: 0 }),
    ])
    expect(invalidRows.errors.map(({ code }) => code)).toEqual([
      'duplicate-row-index',
      'invalid-row-index',
      'no-complete-observations',
    ])
  })

  it('validates standardized result sections and p-values', () => {
    const valid = validateAnalysisResult({
      schemaVersion: 1,
      analysisId: 'fixture.summary',
      summary: 'Structured fixture result.',
    }, {
      expectedAnalysisId: 'fixture.summary',
      schema: { sections: ['summary'] },
    })
    const invalid = validateAnalysisResult({
      schemaVersion: 1,
      analysisId: 'fixture.summary',
      testStatistic: { name: 't', value: 1, pValue: 1.2 },
    }, {
      expectedAnalysisId: 'fixture.summary',
      schema: { sections: ['testStatistic'] },
    })

    expect(valid.valid).toBe(true)
    expect(invalid.errors).toEqual([
      expect.objectContaining({ code: 'invalid-p-value' }),
    ])
  })

  it('validates standardized diagnostic data', () => {
    const valid = validateAnalysisResult({
      schemaVersion: 1,
      analysisId: 'fixture.summary',
      diagnostics: [{
        id: 'residuals-vs-fitted',
        label: 'Residuals vs fitted',
        kind: 'scatter',
        x: [1, 2],
        y: [-1, 1],
      }],
    }, {
      expectedAnalysisId: 'fixture.summary',
      schema: { sections: ['diagnostics'] },
    })
    const invalid = validateAnalysisResult({
      schemaVersion: 1,
      analysisId: 'fixture.summary',
      diagnostics: [{
        id: 'residuals-vs-fitted',
        label: 'Residuals vs fitted',
        kind: 'scatter',
        x: [1, 2],
        y: [1],
      }],
    }, {
      expectedAnalysisId: 'fixture.summary',
      schema: { sections: ['diagnostics'] },
    })

    expect(valid.valid).toBe(true)
    expect(invalid.errors).toEqual([
      expect.objectContaining({ code: 'invalid-result-diagnostic-values' }),
    ])
  })

  it('applies optional parameter defaults and validates supplied parameter values', () => {
    let receivedMethod: string | undefined
    const registry = new AnalysisRegistry()
    registry.register(createDefinition({
      parameters: [{
        key: 'method',
        label: 'Method',
        type: 'select',
        required: true,
        defaultValue: 'standard',
        options: ['standard', 'robust'],
      }],
      compute: (input) => {
        const method = input.parameters?.method
        receivedMethod = typeof method === 'string' ? method : undefined
        return { schemaVersion: 1, analysisId: 'fixture.summary', summary: 'Fixture result.' }
      },
    }))

    expect(registry.execute('fixture.summary', createInput()).summary).toBe('Fixture result.')
    expect(receivedMethod).toBe('standard')
    expect(() => registry.execute('fixture.summary', {
      ...createInput(),
      parameters: { method: 'unsupported' },
    })).toThrow(AnalysisInputError)
  })

  it('surfaces input, result, missing-analysis, and computation errors', () => {
    const inputRegistry = new AnalysisRegistry()
    inputRegistry.register(createDefinition())
    expect(() => inputRegistry.execute('fixture.summary', createInput({ values: ['group'] })))
      .toThrow(AnalysisInputError)

    expect(() => inputRegistry.require('not-registered')).toThrow(AnalysisRegistryError)

    const resultRegistry = new AnalysisRegistry()
    resultRegistry.register(createDefinition({
      compute: () => ({
        schemaVersion: 1,
        analysisId: 'fixture.summary',
        testStatistic: { name: 't', value: 1, pValue: 1.5 },
      }),
      resultSchema: { sections: ['testStatistic'] },
    }))
    expect(() => resultRegistry.execute('fixture.summary', createInput()))
      .toThrow(AnalysisResultError)

    const computationRegistry = new AnalysisRegistry()
    computationRegistry.register(createDefinition({
      compute: () => {
        throw new Error('Computation failed.')
      },
    }))
    expect(() => computationRegistry.execute('fixture.summary', createInput()))
      .toThrow('Computation failed.')
  })
})
