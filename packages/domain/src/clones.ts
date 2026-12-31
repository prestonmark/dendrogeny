import { z } from 'zod'
import { treeSummarySchema } from './me.ts'
import { recordIdSchema } from './records.ts'
import { createTreeRequestSchema } from './trees.ts'

/**
 * Cloning a tree (#199, ADR 0014): a member who owns a tree names a new one, then follows a
 * job while its records are copied from the tree they cloned.
 */

/** `POST /api/trees/:treeId/clones`: the new tree's name, by the rules for creating a tree. */
export const cloneTreeRequestSchema = createTreeRequestSchema

export const CLONE_STATES = ['running', 'done', 'failed'] as const

/**
 * Why a clone failed. source_changed: the tree changed through every try at reading it, or has
 * gone. timed_out is also reported for a run that died, rather than stored.
 */
export const CLONE_FAILURES = ['source_changed', 'timed_out', 'internal_error'] as const

const countSchema = z.int().min(0)

/** How many of each kind a clone copied. */
export const cloneCountsSchema = z.object({
  people: countSchema,
  families: countSchema,
  sources: countSchema,
  rawRecords: countSchema,
})

const jobBase = { id: recordIdSchema, startedAt: z.iso.datetime() }

/**
 * `GET /api/trees/:treeId/clones/:cloneId`, under the new tree: the job's state. A clone starts
 * when it is asked for, so it is never waiting.
 */
export const cloneJobSchema = z.discriminatedUnion('state', [
  z.object({ ...jobBase, state: z.literal('running') }),
  z.object({
    ...jobBase,
    state: z.literal('done'),
    finishedAt: z.iso.datetime(),
    copied: cloneCountsSchema,
  }),
  z.object({
    ...jobBase,
    state: z.literal('failed'),
    finishedAt: z.iso.datetime(),
    failure: z.enum(CLONE_FAILURES),
  }),
])

/** The answer to `POST /api/trees/:treeId/clones` (202): the new tree, and the job to follow. */
export const startedCloneSchema = z.object({ tree: treeSummarySchema, clone: cloneJobSchema })

export type CloneTreeRequest = z.infer<typeof cloneTreeRequestSchema>
export type CloneState = (typeof CLONE_STATES)[number]
export type CloneFailure = (typeof CLONE_FAILURES)[number]
export type CloneCounts = z.infer<typeof cloneCountsSchema>
export type CloneJob = z.infer<typeof cloneJobSchema>
export type StartedClone = z.infer<typeof startedCloneSchema>
