import { z } from 'zod'
import { MATCH_BANDS, MATCH_REASONS } from './duplicates.ts'
import { recordIdSchema } from './records.ts'

/** A tree's possible duplicates, and marking two people as not the same (ADR 0014, #201). */

/** The most pairs one answer gives: the likeliest, as merging those comes first. */
export const MAX_DUPLICATES = 200

const personMatchSchema = z.object({
  a: recordIdSchema,
  b: recordIdSchema,
  score: z.number().min(0).max(100),
  band: z.enum(MATCH_BANDS),
  reasons: z.array(z.enum(MATCH_REASONS)),
})

/** `GET /api/trees/:treeId/duplicates`: the pairs, most likely first. */
export const duplicatesResponseSchema = z.object({
  treeVersion: z.number().int().min(0),
  pairs: z.array(personMatchSchema).max(MAX_DUPLICATES),
  /** How many there are, which may be more than are given. */
  total: z.number().int().min(0),
})

/** `POST /api/trees/:treeId/distinct-people`: two people who aren't the same person. */
export const distinctPeopleSchema = z.strictObject({
  people: z
    .tuple([recordIdSchema, recordIdSchema])
    .refine(([a, b]) => a !== b, { error: 'Two different people are needed' }),
})

export type DuplicatesResponse = z.infer<typeof duplicatesResponseSchema>
export type DistinctPeople = z.infer<typeof distinctPeopleSchema>
