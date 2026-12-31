import { z } from 'zod'

/**
 * The background jobs that hold a tree while they run, refusing other changes (ADR 0009,
 * ADR 0014). The mark is on the tree's META item: `runningJob`, `runningJobKind` and
 * `runningUntil`, when it lapses.
 */
export const RUNNING_JOB_KINDS = ['import', 'clear', 'clone'] as const

export type RunningJobKind = (typeof RUNNING_JOB_KINDS)[number]

/** What a write came to when a job holds the tree. */
export type BusyOutcome = `${RunningJobKind}_running`

/** The API's 409 error code for each job. */
export type BusyError = `${RunningJobKind}_in_progress`

const kindSchema = z.enum(RUNNING_JOB_KINDS)
const itemSchema = z.object({
  // The document client leaves a cancelled transaction's item in DynamoDB's own form.
  runningJobKind: z.union([kindSchema, z.object({ S: kindSchema }).transform(({ S }) => S)]),
})

/** The kind of job holding the tree, from META as a cancelled transaction returns it. */
export function runningKindOf(item: Record<string, unknown>): RunningJobKind {
  const parsed = itemSchema.safeParse(item)
  return parsed.success ? parsed.data.runningJobKind : 'import'
}

/** The outcome for a write refused by the job holding the tree, from META as above. */
export function busyOutcome(item: Record<string, unknown>): BusyOutcome {
  return `${runningKindOf(item)}_running`
}

const ERRORS: Record<BusyOutcome, BusyError> = {
  import_running: 'import_in_progress',
  clear_running: 'clear_in_progress',
  clone_running: 'clone_in_progress',
}

export function busyError(outcome: BusyOutcome): BusyError {
  return ERRORS[outcome]
}
