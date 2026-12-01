export interface AverageRankResult {
  ranks: number[]
  tieGroupSizes: number[]
  hasTies: boolean
}

export function averageRanks(values: readonly number[]): AverageRankResult {
  const ordered = values.map((value, index) => ({ value, index }))
  ordered.sort((left, right) => left.value < right.value ? -1 : left.value > right.value ? 1 : left.index - right.index)
  const ranks = new Array<number>(values.length)
  const tieGroupSizes: number[] = []

  for (let start = 0; start < ordered.length;) {
    let end = start + 1
    while (end < ordered.length && ordered[end].value === ordered[start].value) end += 1
    const tieGroupSize = end - start
    tieGroupSizes.push(tieGroupSize)
    const averageRank = ((start + 1) + end) / 2
    for (let index = start; index < end; index += 1) {
      ranks[ordered[index].index] = averageRank
    }
    start = end
  }

  return { ranks, tieGroupSizes, hasTies: tieGroupSizes.some((size) => size > 1) }
}
