import { describe, expect, it } from 'vitest'
import { createChurnCaseStudyDataset } from '../case-study/caseStudies'
import { executeSimpleSql } from './simpleSql'

describe('executeSimpleSql', () => {
  it('groups and aggregates the current dataset', () => {
    const result = executeSimpleSql(createChurnCaseStudyDataset(), 'SELECT Churn, COUNT(*) AS customers, AVG("Support Tickets") AS avg_tickets FROM dataset GROUP BY Churn ORDER BY Churn')
    expect(result.columns).toEqual(['Churn', 'customers', 'avg_tickets'])
    expect(result.rows).toEqual([{ Churn: 'No', customers: 6, avg_tickets: 1.5 }, { Churn: 'Yes', customers: 4, avg_tickets: 5.5 }])
  })

  it('filters and limits rows', () => {
    const result = executeSimpleSql(createChurnCaseStudyDataset(), "SELECT Customer, Churn FROM dataset WHERE Churn = 'Yes' ORDER BY Customer LIMIT 2")
    expect(result.rows).toEqual([{ Customer: 'Ben', Churn: 'Yes' }, { Customer: 'Diego', Churn: 'Yes' }])
  })
})
