import { describe, expect, it } from 'vitest'
import { createDataset } from '../../utils/data'
import { calculateChurnSummary, getChurnInsight } from './churnInsights'

describe('customer churn case study insights', () => {
  it('summarizes churn rate and group metrics', () => {
    const dataset = createDataset('churn.csv', [
      ['Monthly Spend', 'Support Tickets', 'Tenure Months', 'Churn'],
      ['50', '1', '20', 'No'],
      ['70', '5', '5', 'Yes'],
      ['60', '3', '10', 'No'],
      ['80', '7', '4', 'Yes'],
    ])

    const summary = calculateChurnSummary(dataset)

    expect(summary.churnRate).toBe(0.5)
    expect(summary.churnedCustomers).toBe(2)
    expect(summary.groups.find((group) => group.label === 'Yes')?.averageSupportTickets).toBe(6)
    expect(getChurnInsight(summary)).toContain('50% of customers churned')
  })
})

