import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import { cloneDataset } from './snapshots'

describe('dataset snapshots', () => {
  it('clones rows and metadata without sharing mutable arrays', () => {
    const original = createDataset('sample.csv', [
      ['Name', 'Score'],
      ['Alice', '10'],
    ])
    const snapshot = cloneDataset(original)

    snapshot.rows[0].Name = 'Changed'
    snapshot.variables[0].name = 'Renamed'
    snapshot.sourceRowNumbers.push(99)

    expect(original.rows[0].Name).toBe('Alice')
    expect(original.variables[0].name).toBe('Name')
    expect(original.sourceRowNumbers).toEqual([1])
  })
})

