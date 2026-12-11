import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import { addRollingMetrics, buildTimeSeries, detectAnomalies, forecastMovingAverage } from './timeSeries'

const dataset = createDataset('monthly', [['Date', 'Revenue'], ['2026-01-01', '10'], ['2026-02-01', '12'], ['2026-03-01', '11'], ['2026-04-01', '40']])

describe('time-series calculations', () => {
  it('builds sorted numeric points and rolling metrics', () => {
    const points = addRollingMetrics(buildTimeSeries(dataset, 'Date', 'Revenue'), 2)
    expect(points).toHaveLength(4)
    expect(points[1].rollingMean).toBe(11)
    expect(points[3].rollingMean).toBe(25.5)
  })
  it('flags global z-score anomalies', () => { expect(detectAnomalies(buildTimeSeries(dataset, 'Date', 'Revenue'), 1.5).at(-1)?.anomaly).toBe(true) })
  it('forecasts recursively from a moving average baseline', () => {
    const forecast = forecastMovingAverage(buildTimeSeries(dataset, 'Date', 'Revenue'), 2, 2)
    expect(forecast).toHaveLength(2)
    expect(forecast[0].value).toBe(25.5)
    expect(forecast[1].value).toBe(32.75)
  })
})
