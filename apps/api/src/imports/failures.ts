import type { ImportFailure } from '@dendrogeny/domain'
import { TreeChangedError } from '../records/read-unchanged.ts'
import {
  DeadlineReachedError,
  RawRecordTooLargeError,
  RecordTooLargeError,
} from '../records/repository.ts'

/** A reason to fail the job that the owner can act on. */
export class ImportFailed extends Error {
  override name = 'ImportFailed'
  readonly failure: ImportFailure

  constructor(failure: ImportFailure) {
    super(failure)
    this.failure = failure
  }
}

/** The code to fail a job with for an error. */
export function failureOf(error: unknown): ImportFailure {
  if (error instanceof ImportFailed) return error.failure
  if (error instanceof RecordTooLargeError || error instanceof RawRecordTooLargeError) {
    return 'record_too_large'
  }
  if (error instanceof TreeChangedError) return 'tree_changed'
  if (error instanceof DeadlineReachedError) return 'timed_out'
  return 'internal_error'
}
