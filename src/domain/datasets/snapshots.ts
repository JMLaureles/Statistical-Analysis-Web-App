import type { Dataset } from '../../types'

/**
 * Creates an independent dataset copy for immutable project baselines.
 * Values are intentionally copied at the row/column level because dataset
 * cells are currently primitive values.
 */
export function cloneDataset(dataset: Dataset): Dataset {
  return {
    ...dataset,
    rows: dataset.rows.map((row) => ({ ...row })),
    variables: dataset.variables.map((variable) => ({ ...variable })),
    sourceRowNumbers: [...dataset.sourceRowNumbers],
  }
}

