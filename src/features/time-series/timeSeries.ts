import type { Dataset } from '../../types'

export interface TimeSeriesPoint { date: string; timestamp: number; value: number; rollingMean?: number; rollingStdDev?: number; anomaly?: boolean }
export interface ForecastPoint { date: string; timestamp: number; value: number }

export function buildTimeSeries(dataset: Dataset, dateColumn: string, valueColumn: string): TimeSeriesPoint[] {
  return dataset.rows.flatMap((row) => {
    const timestamp = new Date(String(row[dateColumn] ?? '')).getTime()
    const value = Number(row[valueColumn])
    return Number.isFinite(timestamp) && Number.isFinite(value) ? [{ date: new Date(timestamp).toISOString().slice(0, 10), timestamp, value }] : []
  }).sort((left, right) => left.timestamp - right.timestamp)
}

export function addRollingMetrics(points: TimeSeriesPoint[], windowSize: number): TimeSeriesPoint[] {
  const size = Math.max(1, Math.floor(windowSize))
  return points.map((point, index) => {
    const values = points.slice(Math.max(0, index - size + 1), index + 1).map((item) => item.value)
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
    return { ...point, rollingMean: mean, rollingStdDev: Math.sqrt(variance) }
  })
}

export function detectAnomalies(points: TimeSeriesPoint[], threshold = 2): TimeSeriesPoint[] {
  const mean = points.length ? points.reduce((sum, point) => sum + point.value, 0) / points.length : 0
  const standardDeviation = points.length ? Math.sqrt(points.reduce((sum, point) => sum + (point.value - mean) ** 2, 0) / points.length) : 0
  return points.map((point) => ({ ...point, anomaly: standardDeviation > 0 && Math.abs(point.value - mean) / standardDeviation >= threshold }))
}

export function forecastMovingAverage(points: TimeSeriesPoint[], horizon: number, windowSize: number): ForecastPoint[] {
  if (!points.length) return []
  const horizonSize = Math.max(0, Math.floor(horizon)); const window = Math.max(1, Math.floor(windowSize))
  const interval = points.length > 1 ? Math.max(86_400_000, points[points.length - 1].timestamp - points[points.length - 2].timestamp) : 86_400_000
  const values = points.map((point) => point.value); const forecasts: ForecastPoint[] = []
  for (let index = 1; index <= horizonSize; index += 1) {
    const recent = values.slice(-window); const value = recent.reduce((sum, item) => sum + item, 0) / recent.length
    values.push(value)
    const timestamp = points[points.length - 1].timestamp + interval * index
    forecasts.push({ timestamp, date: new Date(timestamp).toISOString().slice(0, 10), value })
  }
  return forecasts
}
