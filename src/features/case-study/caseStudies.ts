import type { Dataset } from '../../types'
import { createDataset } from '../../utils/data'

export const churnCaseStudySteps = [
  { id: 'context', title: 'Understand the business question', description: 'Identify which customer behaviors are associated with churn.' },
  { id: 'quality', title: 'Check data quality', description: 'Review missing values, unique values, and duplicate rows before analysis.' },
  { id: 'clean', title: 'Clean the dataset', description: 'Fill the missing region value so segment comparisons are complete.' },
  { id: 'query', title: 'Query churn groups', description: 'Use a local SQL query to summarize churned and retained customers.' },
  { id: 'explore', title: 'Explore relationships', description: 'Use the Chart workspace to compare monthly spend and support tickets.' },
  { id: 'compare', title: 'Compare churn groups', description: 'Use Statistical Analysis to compare churned and retained customers.' },
] as const

export type ChurnCaseStudyStepId = typeof churnCaseStudySteps[number]['id']

export function createChurnCaseStudyDataset(): Dataset {
  return createDataset('Customer churn case study', [
    ['Customer', 'Monthly Spend', 'Support Tickets', 'Tenure Months', 'Region', 'Churn'],
    ['Ava', '49', '1', '24', 'North', 'No'],
    ['Ben', '72', '5', '8', 'South', 'Yes'],
    ['Cara', '65', '2', '18', 'North', 'No'],
    ['Diego', '39', '7', '5', '', 'Yes'],
    ['Ella', '88', '1', '36', 'East', 'No'],
    ['Finn', '54', '4', '11', 'South', 'Yes'],
    ['Grace', '91', '0', '42', 'East', 'No'],
    ['Hugo', '44', '6', '7', 'West', 'Yes'],
    ['Iris', '67', '2', '21', 'West', 'No'],
    ['Jon', '58', '3', '14', 'South', 'No'],
  ])
}

