import { describe, expect, it } from 'vitest'
import { getGroupColor, naturalCompare, scalePointSizes, sortRowIndices } from './chart'

describe('chart helpers', () => {
  it('sorts category names with numeric-aware alphabetical order', () => {
    expect(['Group 10', 'Group 2', 'Alpha'].sort(naturalCompare)).toEqual([
      'Alpha', 'Group 2', 'Group 10',
    ])
  })

  it('assigns gradient colors in sorted palette order', () => {
    const colors = [0, 1, 2].map((index) => getGroupColor('viridis', index, 3))
    expect(colors[0]).not.toBe(colors[1])
    expect(colors[1]).not.toBe(colors[2])
    expect(getGroupColor('ocean', 0, 1)).toBe('#1e93cd')
  })

  it('scales numeric values to the full marker range and uses a fallback for missing values', () => {
    expect(scalePointSizes([10, 20, null, 'invalid'], 5, 22, 7)).toEqual([5, 22, 7, 7])
    expect(scalePointSizes([4, 4], 5, 22, 7)).toEqual([13.5, 13.5])
  })

  it('sorts mixed table values naturally and keeps missing values last', () => {
    const rows = [{ value: 'Group 10' }, { value: null }, { value: 'Group 2' }]
    expect(sortRowIndices([0, 1, 2], rows, 'value', 'asc')).toEqual([2, 0, 1])
    expect(sortRowIndices([0, 1, 2], rows, 'value', 'desc')).toEqual([0, 2, 1])
  })
})
