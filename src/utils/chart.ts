export type GroupPalette = 'viridis' | 'ocean' | 'sunset'
export type SortDirection = 'asc' | 'desc'

const paletteStops: Record<GroupPalette, string[]> = {
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  ocean: ['#082f49', '#0369a1', '#38bdf8', '#a5f3fc'],
  sunset: ['#7f1d1d', '#ea580c', '#fbbf24', '#fce7a8'],
}

function hexToRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

export function naturalCompare(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
}

export function getGroupColor(palette: GroupPalette, index: number, count: number) {
  const stops = paletteStops[palette]
  const position = count <= 1 ? 0.5 : index / (count - 1)
  const segment = position * (stops.length - 1)
  const start = Math.floor(segment)
  const fraction = segment - start
  const first = hexToRgb(stops[start])
  const second = hexToRgb(stops[Math.min(start + 1, stops.length - 1)])
  const channels = [first.r, first.g, first.b].map((channel, channelIndex) => {
    const target = [second.r, second.g, second.b][channelIndex]
    return Math.round(channel + (target - channel) * fraction)
  })
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

export function scalePointSizes(values: unknown[], minimum = 5, maximum = 22, fallback = 7) {
  let low = Number.POSITIVE_INFINITY
  let high = Number.NEGATIVE_INFINITY
  for (const value of values) {
    if (value == null || value === '') continue
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) continue
    low = Math.min(low, numeric)
    high = Math.max(high, numeric)
  }
  if (low === Number.POSITIVE_INFINITY) return values.map(() => fallback)
  const span = high - low
  return values.map((value) => {
    if (value == null || value === '') return fallback
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return fallback
    return span === 0 ? (minimum + maximum) / 2 : minimum + ((numeric - low) / span) * (maximum - minimum)
  })
}

export function sortRowIndices(
  indices: number[],
  rows: Record<string, unknown>[],
  column: string,
  direction: SortDirection,
) {
  const sign = direction === 'asc' ? 1 : -1
  return [...indices].sort((leftIndex, rightIndex) => {
    const left = rows[leftIndex]?.[column]
    const right = rows[rightIndex]?.[column]
    if (left == null || left === '') return right == null || right === '' ? leftIndex - rightIndex : 1
    if (right == null || right === '') return -1
    const leftNumber = typeof left === 'number' ? left : Number(left)
    const rightNumber = typeof right === 'number' ? right : Number(right)
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      return (leftNumber - rightNumber) * sign || leftIndex - rightIndex
    }
    return naturalCompare(String(left), String(right)) * sign || leftIndex - rightIndex
  })
}
