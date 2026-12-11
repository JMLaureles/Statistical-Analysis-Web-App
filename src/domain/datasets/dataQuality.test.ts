import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import { profileDataset } from './dataQuality'

describe('dataset quality profiling', () => {
  it('reports missing cells, duplicate rows, and column summaries', () => {
    const dataset = createDataset('quality.csv', [
      ['Name', 'Region', 'Score'],
      ['Alice', 'North', '10'],
      ['Bob', '', '20'],
      ['Bob', '', '20'],
    ])

    expect(profileDataset(dataset)).toMatchObject({
      rowCount: 3,
      columnCount: 3,
      missingCells: 2,
      duplicateRows: 1,
    })
    expect(profileDataset(dataset).columns.find((column) => column.name === 'Region')).toMatchObject({ missing: 2 })
  })
})

