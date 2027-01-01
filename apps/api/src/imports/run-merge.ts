import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
  MAX_IMPORT_BYTES,
  applyImportRequestSchema,
  planImport,
  proposeImport,
  type ImportFile,
  type ImportFailure,
  type TreeRecords,
} from '@dendrogeny/domain'
import { importGedcom, type ImportReport } from '@dendrogeny/gedcom'
import { TreeChangedError, readUnchanged } from '../records/read-unchanged.ts'
import type { RecordRepository } from '../records/repository.ts'
import type { ImportStepRequest, Upload } from './event.ts'
import { ImportFailed, failureOf } from './failures.ts'
import { fileIds } from './file-ids.ts'
import { deleteKept, proposalKeys, type ImportFileStore } from './files.ts'
import { readUpload } from './read-upload.ts'
import type { ImportRepository, StoredImportJob } from './repository.ts'
import { IMPORT_STOP_SECONDS, IMPORT_TIMEOUT_SECONDS, PROPOSAL_DAYS } from './state.ts'

/**
 * The import function's two steps for a merged import (ADR 0014, #202): matching the file with
 * the tree, which changes nothing in it, and applying the matches the owner accepted. Logs hold
 * only IDs, counts, codes, durations and error types: never the file's contents.
 */

export interface MergeDependencies {
  records: RecordRepository
  imports: ImportRepository
  files: ImportFileStore
  /** The current time; tests may fix it. */
  now?: (() => Date) | undefined
}

/** done or failed: this run moved the job on. skipped: there was nothing for it to do. */
export type StepOutcome = 'done' | 'failed' | 'skipped'

const DAY_MS = 24 * 60 * 60 * 1000

function logger(ids: { treeId: string; importId: string }) {
  return {
    info(event: string, fields: Record<string, unknown> = {}) {
      console.info(JSON.stringify({ level: 'info', event, ...ids, ...fields }))
    },
    failed(event: string, failure: ImportFailure, error: unknown, durationMs: number) {
      const errorType = error instanceof Error ? error.name : typeof error
      console.error(
        JSON.stringify({ level: 'error', event, ...ids, failure, errorType, durationMs }),
      )
    },
  }
}

/**
 * The file's records under the same IDs each time, and the report on reading it. `ownMedia` are
 * the tree's photos and documents, which its own download names (#244).
 */
function readRecords(
  bytes: Uint8Array,
  importId: string,
  ownMedia: ReadonlySet<string> = new Set(),
): ImportFile & { report: ImportReport } {
  const ids = fileIds(importId)
  const { people, families, sources, otherRecords, report } = importGedcom(readUpload(bytes), {
    newId: ids.newId,
    ownMedia,
  })
  return { people, families, sources, raw: otherRecords, madeIds: ids.made, report }
}

async function readTree(records: RecordRepository, treeId: string): Promise<TreeRecords> {
  const [people, families, sources, raw] = await Promise.all([
    records.list(treeId, 'person'),
    records.list(treeId, 'family'),
    records.list(treeId, 'source'),
    records.listRawRecords(treeId),
  ])
  return { people, families, sources, raw }
}

/** Matches a file just uploaded, keeping a copy of it for the steps after. */
export async function matchUpload(
  dependencies: MergeDependencies,
  upload: Upload,
  job: StoredImportJob,
): Promise<StepOutcome> {
  const { imports, files, now = () => new Date() } = dependencies
  const { treeId, importId, key } = upload
  const startedAt = now()
  const expiresAt = new Date(startedAt.getTime() + PROPOSAL_DAYS * DAY_MS)
  if (!(await imports.startMatching(treeId, importId, { startedAt, expiresAt }))) {
    // Another delivery of the same event is running it.
    logger({ treeId, importId }).info('import_skipped', { reason: 'not_waiting' })
    return 'skipped'
  }
  try {
    return await match(dependencies, { treeId, importId }, startedAt, async () => {
      if (upload.size > job.size || upload.size > MAX_IMPORT_BYTES) {
        throw new ImportFailed('file_too_large')
      }
      const bytes = await files.read(key)
      if (bytes.length > job.size) throw new ImportFailed('file_too_large')
      await files.save(
        proposalKeys(treeId, importId).file,
        gzipSync(bytes),
        'text/plain; charset=utf-8',
      )
      return bytes
    })
  } finally {
    await files.delete(key)
  }
}

/** Runs a step the API started. Repeated events, and those past the timeout, do nothing. */
export async function runImportStep(
  dependencies: MergeDependencies,
  { treeId, importId, step }: ImportStepRequest,
): Promise<StepOutcome> {
  const { imports, files, now = () => new Date() } = dependencies
  const began = now()
  const log = logger({ treeId, importId })
  const state = step === 'match' ? 'matching' : 'applying'
  const job = await imports.get(treeId, importId)
  if (job?.state !== state) {
    log.info('import_skipped', { reason: job === undefined ? 'no_job' : 'moved_on' })
    return 'skipped'
  }
  if (began.getTime() >= Date.parse(job.startedAt) + IMPORT_TIMEOUT_SECONDS * 1000) {
    // Its mark on the tree has lapsed, so the tree may be in use.
    log.info('import_skipped', { reason: 'timed_out' })
    return 'skipped'
  }
  const claim = await imports.claim(treeId, importId, state, began)
  if (!claim) {
    log.info('import_skipped', { reason: 'claimed' })
    return 'skipped'
  }
  if (step === 'apply') return apply(dependencies, job, claim.entryId, began)
  return match(dependencies, { treeId, importId }, began, async () =>
    gunzipSync(await files.read(proposalKeys(treeId, importId).file)),
  )
}

/** Compares the file with the tree, and leaves a proposal for the owner to review. */
async function match(
  { records, imports, files, now = () => new Date() }: MergeDependencies,
  { treeId, importId }: { treeId: string; importId: string },
  startedAt: Date,
  readBytes: () => Promise<Uint8Array>,
): Promise<StepOutcome> {
  const log = logger({ treeId, importId })
  const duration = () => now().getTime() - startedAt.getTime()
  try {
    const file = readRecords(await readBytes(), importId)
    const { state, data: tree } = await readUnchanged(records, treeId, () =>
      readTree(records, treeId),
    )
    const proposal = proposeImport(file, tree)
    await files.save(
      proposalKeys(treeId, importId).proposal,
      gzipSync(JSON.stringify(proposal)),
      'application/json',
    )
    await imports.review(treeId, importId, {
      treeVersion: state.version,
      counts: proposal.counts,
      matchedAt: now(),
    })
    log.info('import_matched', { counts: proposal.counts, durationMs: duration() })
    return 'done'
  } catch (error) {
    const failure = failureOf(error)
    log.failed('import_match_failed', failure, error, duration())
    // The file can be matched again once the tree is quieter, so that failure keeps it.
    if (!(error instanceof TreeChangedError)) await deleteKept(files, treeId, importId)
    // Its job goes with the tree's records when the tree is cleared.
    if ((await imports.get(treeId, importId))?.state === 'matching') {
      await imports.fail(treeId, importId, failure, now())
    }
    return 'failed'
  }
}

/**
 * Merges the file into the tree, which the job holds. The tree hasn't changed since the file was
 * matched, so the matches accepted still hold. A failure part way leaves what was written.
 */
async function apply(
  { records, imports, files, now = () => new Date() }: MergeDependencies,
  job: StoredImportJob & { startedAt: string },
  entryId: string | undefined,
  began: Date,
): Promise<StepOutcome> {
  const { treeId, id: importId } = job
  const log = logger({ treeId, importId })
  const keys = proposalKeys(treeId, importId)
  const duration = () => now().getTime() - began.getTime()
  try {
    if (entryId === undefined) throw new Error('A merged import has no history entry')
    const [fileBytes, acceptedBytes, tree, media] = await Promise.all([
      files.read(keys.file),
      files.read(keys.accepted),
      readTree(records, treeId),
      records.list(treeId, 'media'),
    ])
    const ownMedia = new Set(media.map(({ id }) => id))
    const { report, ...file } = readRecords(gunzipSync(fileBytes), importId, ownMedia)
    const { accept } = applyImportRequestSchema.parse(
      JSON.parse(gunzipSync(acceptedBytes).toString('utf8')),
    )
    const plan = planImport({ file, tree, accept, newId: randomUUID })
    const stopAt = new Date(Date.parse(job.startedAt) + IMPORT_STOP_SECONDS * 1000)
    await records.applyImport(treeId, plan, { entryId, stopAt })
    await imports.finish(treeId, importId, { ...report, merge: plan.merge }, now())

    const { matched, added, changed, conflictCount } = plan.merge
    log.info('import_applied', {
      matched,
      added,
      changed,
      conflicts: conflictCount,
      rawRecords: plan.raw.length,
      durationMs: duration(),
    })
    return 'done'
  } catch (error) {
    const failure = failureOf(error)
    log.failed('import_apply_failed', failure, error, duration())
    await imports.fail(treeId, importId, failure, now())
    return 'failed'
  } finally {
    await deleteKept(files, treeId, importId)
  }
}
