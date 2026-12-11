import type { Dataset } from '../../types'
import { isMissing } from '../../utils/values'

export interface ChurnGroupSummary {
  label: string
  count: number
  averageMonthlySpend: number
  averageSupportTickets: number
  averageTenureMonths: number
}

export interface ChurnSummary {
  totalCustomers: number
  churnedCustomers: number
  churnRate: number
  groups: ChurnGroupSummary[]
}

function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

export function calculateChurnSummary(dataset: Dataset): ChurnSummary {
  const groups = new Map<string, Record<string, unknown>[]>()
  for (const row of dataset.rows) {
    const label = String(row.Churn ?? 'Unknown')
    const rows = groups.get(label)
    if (rows) rows.push(row)
    else groups.set(label, [row])
  }
  const summaries = [...groups.entries()].map(([label, rows]) => ({
    label,
    count: rows.length,
    averageMonthlySpend: average(rows.flatMap((row) => typeof row['Monthly Spend'] === 'number' ? [row['Monthly Spend']] : [])),
    averageSupportTickets: average(rows.flatMap((row) => typeof row['Support Tickets'] === 'number' ? [row['Support Tickets']] : [])),
    averageTenureMonths: average(rows.flatMap((row) => typeof row['Tenure Months'] === 'number' ? [row['Tenure Months']] : [])),
  })).sort((left, right) => left.label.localeCompare(right.label))
  const churnedCustomers = groups.get('Yes')?.length ?? 0
  return {
    totalCustomers: dataset.rows.length,
    churnedCustomers,
    churnRate: dataset.rows.length ? churnedCustomers / dataset.rows.length : 0,
    groups: summaries,
  }
}

export function getChurnInsight(summary: ChurnSummary): string {
  const churned = summary.groups.find((group) => group.label === 'Yes')
  const retained = summary.groups.find((group) => group.label === 'No')
  if (!churned || !retained) return 'The dataset does not contain both churned and retained customers, so a group comparison is not available.'
  const tenureDifference = retained.averageTenureMonths - churned.averageTenureMonths
  return `In this sample, ${Math.round(summary.churnRate * 100)}% of customers churned. Churned customers averaged ${churned.averageSupportTickets.toFixed(1)} support tickets versus ${retained.averageSupportTickets.toFixed(1)} for retained customers, while retained customers had ${tenureDifference.toFixed(1)} more months of tenure on average. These are descriptive patterns from a small synthetic sample, not proof of causation.`
}

export function hasMissingChurnInputs(dataset: Dataset): boolean {
  return dataset.rows.some((row) => isMissing(row.Churn) || isMissing(row['Support Tickets']) || isMissing(row['Tenure Months']))
}

