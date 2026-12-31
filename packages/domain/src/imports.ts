import { z } from 'zod'
import { MATCH_BANDS, MATCH_REASONS } from './duplicates.ts'
import { personSchema, recordIdSchema } from './records.ts'
import { treeGraphFamilySchema, treeGraphPersonSchema } from './tree-graph.ts'

/**
 * Import jobs (ADR 0009): the owner states the file's size, gets a presigned POST to upload
 * it straight to S3, then follows the job until it is done or failed.
 *
 * A merged import (ADR 0014, #202), into a tree with data, stops on the way for the owner to
 * review: waiting, matching, review, applying, then done or failed. Nothing in the tree changes
 * before `applying`.
 */

/** The largest GEDCOM file accepted for import, in bytes. */
export const MAX_IMPORT_BYTES = 20_000_000

export const IMPORT_STATES = [
  'waiting',
  'running',
  'matching',
  'review',
  'applying',
  'done',
  'failed',
] as const

/**
 * Why an import failed. not_uploaded, timed_out and expired are reported when a job ran out of
 * time, though a run that stops itself in time stores timed_out. A merged import can also fail
 * because the tree kept changing while it was matched (tree_changed), or because another import
 * was started while it waited for review (replaced).
 */
export const IMPORT_FAILURES = [
  'unreadable_file',
  'unsupported_encoding',
  'tree_not_empty',
  'file_too_large',
  'record_too_large',
  'not_uploaded',
  'timed_out',
  'internal_error',
  'tree_changed',
  'expired',
  'replaced',
] as const

/**
 * `POST /api/trees/:treeId/imports`: only the size, and whether to merge into the tree's data.
 * A file name could name a family.
 */
export const startImportRequestSchema = z.strictObject({
  size: z.int().min(1).max(MAX_IMPORT_BYTES),
  merge: z.boolean().optional(),
})

/** A presigned POST: send `fields`, then the file, as multipart form data to `url`. */
export const importUploadSchema = z.object({
  url: z.url(),
  fields: z.record(z.string(), z.string()),
})

export const startImportResponseSchema = z.object({
  importId: recordIdSchema,
  upload: importUploadSchema,
  /** When the upload link stops working. */
  expiresAt: z.iso.datetime(),
})

const countSchema = z.int().min(0)

/** A code with how often it came up, and the first few line numbers. */
const codeCountSchema = z.object({
  code: z.string(),
  count: countSchema,
  lineNumbers: z.array(countSchema),
})

/**
 * What an import did, as `packages/gedcom` reports it: counts, tags, codes and line numbers
 * only, never text from the file, so it is safe to store and show (ADR 0005).
 */
export const importReportSchema = z.object({
  counts: z.object({
    people: countSchema,
    families: countSchema,
    sources: countSchema,
    citations: countSchema,
    notes: countSchema,
  }),
  unusedSharedNotes: countSchema,
  restrictedRecords: countSchema,
  droppedChangeStamps: countSchema,
  keptRaw: z.array(z.object({ tag: z.string(), count: countSchema })),
  warnings: z.array(codeCountSchema),
  problems: z.array(codeCountSchema),
})

const recordCountsSchema = z.object({
  people: countSchema,
  families: countSchema,
  sources: countSchema,
})

/** What can differ between a file and the tree, where the tree's own is kept. */
export const IMPORT_CONFLICT_FACTS = ['sex', 'birth', 'death', 'parents'] as const

/** The most conflicts a report lists, so it fits in the job. The rest are only counted. */
export const MAX_IMPORT_CONFLICTS = 500

/** What a merged import did. IDs and counts only, as for the rest of the report. */
export const importMergeSchema = z.object({
  /** How many of the file's people were merged into someone in the tree. */
  matched: countSchema,
  added: recordCountsSchema,
  changed: recordCountsSchema,
  /** People in the tree whose facts differ in the file, or whom it gives other parents. */
  conflicts: z
    .array(z.object({ personId: recordIdSchema, fact: z.enum(IMPORT_CONFLICT_FACTS) }))
    .max(MAX_IMPORT_CONFLICTS),
  /** How many there were, listed or not. */
  conflictCount: countSchema,
})

/** What a file's records came to when matched with the tree. */
export const proposalCountsSchema = z.object({
  /** The file's people by their best match, and those with none. */
  people: z.object({
    sure: countSchema,
    likely: countSchema,
    possible: countSchema,
    new: countSchema,
  }),
  /** How many people have a best match with facts that differ. */
  differing: countSchema,
  /** The file's families. Which ones match depends on the people the owner accepts. */
  families: countSchema,
  sources: z.object({ matched: countSchema, new: countSchema }),
})

/** A proposal, as the review page reads it from its link: family data, so never logged. */
export const importProposalSchema = z.object({
  counts: proposalCountsSchema,
  /** Best first, and a few at most for each of the file's people. */
  matches: z.array(
    z.object({
      /** The file's person, by the ID they get each time the file is read for this import. */
      file: recordIdSchema,
      /** The tree's person. */
      person: recordIdSchema,
      score: z.int().min(0).max(100),
      band: z.enum(MATCH_BANDS),
      reasons: z.array(z.enum(MATCH_REASONS)),
      /** The facts that differ. The tree's own are kept. */
      differs: z.array(z.enum(['sex', 'birth', 'death'])),
    }),
  ),
  /** Everyone in the file in brief, as the graph gives the tree's people. */
  file: z.object({
    people: z.array(treeGraphPersonSchema),
    families: z.array(treeGraphFamilySchema),
  }),
  /** The people in the matches in full, but for raw GEDCOM. */
  details: z.object({ file: z.array(personSchema), tree: z.array(personSchema) }),
})

/**
 * `POST /api/trees/:treeId/imports/:importId/apply`: the matches accepted, from the proposal made
 * at that tree version. Everyone else in the file becomes a new person. Nobody is in two.
 */
export const applyImportRequestSchema = z
  .strictObject({
    treeVersion: countSchema,
    accept: z.array(z.strictObject({ file: recordIdSchema, person: recordIdSchema })),
  })
  .superRefine(({ accept }, context) => {
    for (const side of ['file', 'person'] as const) {
      const seen = new Set<string>()
      accept.forEach((pair, index) => {
        if (seen.has(pair[side])) {
          context.addIssue({
            code: 'custom',
            message: 'Someone is in two matches',
            path: ['accept', index, side],
          })
        }
        seen.add(pair[side])
      })
    }
  })

/** What a job waiting for review holds. */
export const importReviewFields = {
  matchedAt: z.iso.datetime(),
  /** When the proposal and its file are deleted, unless it's applied first. */
  expiresAt: z.iso.datetime(),
  /** The tree version the file was matched against. */
  treeVersion: countSchema,
  counts: proposalCountsSchema,
}

const jobBase = { id: recordIdSchema, createdAt: z.iso.datetime() }

/** `GET /api/trees/:treeId/imports/:importId`: the job's state, by state. */
export const importJobSchema = z.discriminatedUnion('state', [
  z.object({ ...jobBase, state: z.literal('waiting'), uploadExpiresAt: z.iso.datetime() }),
  z.object({ ...jobBase, state: z.literal('running'), startedAt: z.iso.datetime() }),
  z.object({ ...jobBase, state: z.literal('matching'), startedAt: z.iso.datetime() }),
  z.object({
    ...jobBase,
    ...importReviewFields,
    state: z.literal('review'),
    /** Where to download the proposal, for a short time. Read the job again for a new link. */
    proposal: z.object({ url: z.url(), expiresAt: z.iso.datetime() }),
  }),
  z.object({ ...jobBase, state: z.literal('applying'), startedAt: z.iso.datetime() }),
  z.object({
    ...jobBase,
    state: z.literal('done'),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    /** A merged import's report also says what it did to the tree. */
    report: importReportSchema.extend({ merge: importMergeSchema.optional() }),
  }),
  z.object({
    ...jobBase,
    state: z.literal('failed'),
    /** Missing when it failed before it started. */
    startedAt: z.iso.datetime().optional(),
    finishedAt: z.iso.datetime(),
    failure: z.enum(IMPORT_FAILURES),
  }),
])

/**
 * `GET /api/trees/:treeId/imports`: the merged import under way in the tree, if there is one, so
 * its owner can find their way back to it (#203).
 */
export const currentImportResponseSchema = z.object({
  current: z
    .object({
      id: recordIdSchema,
      state: z.enum(['matching', 'review', 'applying']),
      /** One waiting for review: when its file and proposal are deleted. */
      expiresAt: z.iso.datetime().optional(),
    })
    .optional(),
})

export type ImportState = (typeof IMPORT_STATES)[number]
export type ImportFailure = (typeof IMPORT_FAILURES)[number]
export type StartImportRequest = z.infer<typeof startImportRequestSchema>
export type ImportUpload = z.infer<typeof importUploadSchema>
export type StartImportResponse = z.infer<typeof startImportResponseSchema>
export type ImportJobReport = z.infer<typeof importReportSchema>
export type ImportMerge = z.infer<typeof importMergeSchema>
export type ImportConflictFact = (typeof IMPORT_CONFLICT_FACTS)[number]
export type ProposalCounts = z.infer<typeof proposalCountsSchema>
export type ImportProposal = z.infer<typeof importProposalSchema>
export type ApplyImportRequest = z.infer<typeof applyImportRequestSchema>
export type ImportJob = z.infer<typeof importJobSchema>
export type CurrentImportResponse = z.infer<typeof currentImportResponseSchema>
export type CurrentImport = NonNullable<CurrentImportResponse['current']>
