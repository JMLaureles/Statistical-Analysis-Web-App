import type { AnalysisValidationResult } from './types'

export type AnalysisRegistryErrorCode =
  | 'duplicate-analysis-id'
  | 'invalid-analysis-definition'
  | 'analysis-not-found'

export class AnalysisRegistryError extends Error {
  readonly code: AnalysisRegistryErrorCode

  constructor(
    code: AnalysisRegistryErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'AnalysisRegistryError'
    this.code = code
  }
}

export class AnalysisInputError extends Error {
  readonly validation: AnalysisValidationResult

  constructor(validation: AnalysisValidationResult) {
    super(validation.errors.map(({ message }) => message).join('; ') || 'Analysis input is invalid.')
    this.name = 'AnalysisInputError'
    this.validation = validation
  }
}

export class AnalysisResultError extends Error {
  readonly validation: AnalysisValidationResult

  constructor(validation: AnalysisValidationResult) {
    super(validation.errors.map(({ message }) => message).join('; ') || 'Analysis result is invalid.')
    this.name = 'AnalysisResultError'
    this.validation = validation
  }
}
