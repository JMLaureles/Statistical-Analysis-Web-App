import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import { applyTransformation, replayTransformations } from './applyTransformation'

const dataset = createDataset('sample', [['Name', 'Score'], ['A', ''], ['B', '2'], ['B', '2']])
const fill = (value: unknown) => ({ id: 'fill', type: 'fill-missing' as const, label: 'Fill score', parameters: { column: 'Score', value }, enabled: true, createdAt: '2026-12-11' })

describe('transformation application', () => {
  it('applies fill and removes duplicates', () => {
    const transformed = replayTransformations(dataset, [fill(0), { id: 'dedupe', type: 'remove-duplicates', label: 'Remove duplicates', parameters: { columns: ['Name', 'Score'] }, enabled: true, createdAt: '2026-12-11' }])
    expect(transformed.rows).toEqual([{ Name: 'A', Score: 0 }, { Name: 'B', Score: 2 }])
    expect(transformed.sourceRowNumbers).toEqual([1, 2])
  })
  it('can disable a step during replay', () => { expect(applyTransformation(dataset, { ...fill(0), enabled: false }).rows).toEqual(dataset.rows) })
  it('supports statistical fills without converting missing values to zero', () => {
    const transformed = applyTransformation(dataset, { ...fill(null), id: 'mean', parameters: { column: 'Score', strategy: 'mean' } })
    expect(transformed.rows[0].Score).toBeCloseTo(4 / 3)
    const typed = applyTransformation(dataset, { id: 'type', type: 'change-type', label: 'Number', parameters: { column: 'Score', dataType: 'number' }, enabled: true, createdAt: '2026-12-11' })
    expect(typed.rows[0].Score).toBeNull()
  })
  it('replaces placeholder values with missing or explicit values', () => {
    const source = createDataset('placeholders', [['Name', 'Status'], ['A', '-'], ['B', 'Active'], ['C', '-']])
    const missing = applyTransformation(source, { id: 'replace-missing', type: 'replace-values', label: 'Replace dash', parameters: { column: 'Status', fromValue: '-', toValue: null }, enabled: true, createdAt: '2026-12-11' })
    expect(missing.rows.map((row) => row.Status)).toEqual([null, 'Active', null])
    const explicit = applyTransformation(source, { id: 'replace-explicit', type: 'replace-values', label: 'Replace dash', parameters: { column: 'Status', fromValue: '-', toValue: 'Unknown' }, enabled: true, createdAt: '2026-12-11' })
    expect(explicit.rows.map((row) => row.Status)).toEqual(['Unknown', 'Active', 'Unknown'])
  })
  it('trims, normalizes, and drops incomplete rows', () => {
    const source = createDataset('text', [['Name', 'Group'], [' Alice ', 'YES'], ['', 'No']])
    const transformed = replayTransformations(source, [
      { id: 'trim', type: 'trim-text', label: 'Trim', parameters: { column: 'Name' }, enabled: true, createdAt: '2026-12-11' },
      { id: 'normalize', type: 'normalize-category', label: 'Normalize', parameters: { column: 'Group', casing: 'lower' }, enabled: true, createdAt: '2026-12-11' },
      { id: 'drop', type: 'drop-missing-rows', label: 'Drop', parameters: { column: 'Name' }, enabled: true, createdAt: '2026-12-11' },
    ])
    expect(transformed.rows).toEqual([{ Name: 'Alice', Group: 'yes' }])
  })
})
