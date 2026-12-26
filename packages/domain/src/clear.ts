import { z } from 'zod'
import { recordIdSchema, SHORT_TEXT } from './records.ts'

/**
 * Clearing a tree (ADR 0009): the owner confirms with the tree's exact name, then follows a
 * job while the clear function deletes every person, family, source and import in it.
 */

/** `POST /api/trees/:treeId/clears`: the tree's exact name confirms it. */
export const clearTreeRequestSchema = z.strictObject({
  confirm: z.string().max(SHORT_TEXT),
})

export const CLEAR_STATES = ['running', 'done', 'failed'] as const

/** Why a clear failed. timed_out is also reported for a run that died, rather than stored. */
export const CLEAR_FAILURES = ['timed_out', 'internal_error'] as const

const countSchema = z.int().min(0)

/** How many of each kind a clear deleted. */
export const clearCountsSchema = z.object({
  people: countSchema,
  families: countSchema,
  sources: countSchema,
  rawRecords: countSchema,
  imports: countSchema,
})

const jobBase = { id: recordIdSchema, startedAt: z.iso.datetime() }

/**
 * The answer to `POST /clears` (202, running) and `GET /clears/:clearId`: the job's state.
 * A clear starts when it is asked for, so it is never waiting.
 */
export const clearJobSchema = z.discriminatedUnion('state', [
  z.object({ ...jobBase, state: z.literal('running') }),
  z.object({
    ...jobBase,
    state: z.literal('done'),
    finishedAt: z.iso.datetime(),
    deleted: clearCountsSchema,
  }),
  z.object({
    ...jobBase,
    state: z.literal('failed'),
    finishedAt: z.iso.datetime(),
    failure: z.enum(CLEAR_FAILURES),
  }),
])

export type ClearTreeRequest = z.infer<typeof clearTreeRequestSchema>
export type ClearState = (typeof CLEAR_STATES)[number]
export type ClearFailure = (typeof CLEAR_FAILURES)[number]
export type ClearCounts = z.infer<typeof clearCountsSchema>
export type ClearJob = z.infer<typeof clearJobSchema>
