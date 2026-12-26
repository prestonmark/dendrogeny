import { randomUUID } from 'node:crypto'
import { MAX_IMPORT_BYTES, type ImportFailure } from '@dendrogeny/domain'
import { importGedcom, readGedcom, type ImportedTree } from '@dendrogeny/gedcom'
import {
  RawRecordTooLargeError,
  RecordTooLargeError,
  type RecordRepository,
} from '../records/repository.ts'
import type { Upload } from './event.ts'
import type { UploadStore } from './files.ts'
import type { ImportRepository } from './repository.ts'

export interface ImportDependencies {
  records: RecordRepository
  imports: ImportRepository
  files: UploadStore
  /** The current time; tests may fix it. */
  now?: () => Date
  /** New record IDs; tests may make them predictable. */
  newId?: () => string
}

/** done or failed: this run moved the job on. skipped: there was nothing for it to do. */
export type ImportOutcome = 'done' | 'failed' | 'skipped'

/** A reason to fail the job that the owner can act on. */
class ImportFailed extends Error {
  override name = 'ImportFailed'
  readonly failure: ImportFailure

  constructor(failure: ImportFailure) {
    super(failure)
    this.failure = failure
  }
}

function failureOf(error: unknown): ImportFailure {
  if (error instanceof ImportFailed) return error.failure
  if (error instanceof RecordTooLargeError || error instanceof RawRecordTooLargeError) {
    return 'record_too_large'
  }
  return 'internal_error'
}

/**
 * Imports one uploaded GEDCOM file into its job's tree (ADR 0009): starts the job once,
 * reads and imports the file with packages/gedcom, writes the records in batches, then
 * finishes the job, increasing the tree version once. A failure deletes what it wrote and
 * fails the job with a code. The upload is deleted at the end, either way.
 *
 * Logs hold only IDs, counts, codes, durations and error types: never the file's contents.
 */
export async function runImport(
  { records, imports, files, now = () => new Date(), newId = randomUUID }: ImportDependencies,
  upload: Upload,
): Promise<ImportOutcome> {
  const { treeId, importId, key } = upload
  const startedAt = now()
  const log = (event: string, fields: Record<string, unknown> = {}) => {
    console.info(JSON.stringify({ level: 'info', event, treeId, importId, ...fields }))
  }

  const job = await imports.get(treeId, importId)
  if (job === undefined || job.state === 'done' || job.state === 'failed') {
    // Nothing will use the file: its job has gone or has finished.
    await files.delete(key)
    log('import_skipped', { reason: job === undefined ? 'no_job' : 'finished' })
    return 'skipped'
  }
  const started =
    job.state === 'waiting' ? await imports.start(treeId, importId, startedAt) : 'not_waiting'
  if (started === 'not_waiting') {
    // Another delivery of the same event is running it.
    log('import_skipped', { reason: 'not_waiting' })
    return 'skipped'
  }
  if (started === 'tree_busy') {
    // Another import is filling the tree, so this one would not go into an empty tree.
    await imports.fail(treeId, importId, 'tree_not_empty', now())
    await files.delete(key)
    log('import_failed', { failure: 'tree_not_empty' })
    return 'failed'
  }

  let imported: ImportedTree | undefined
  let writing = false
  try {
    if (upload.size > job.size || upload.size > MAX_IMPORT_BYTES) {
      throw new ImportFailed('file_too_large')
    }
    const bytes = await files.read(key)
    if (bytes.length > job.size) throw new ImportFailed('file_too_large')

    const read = readGedcom(bytes)
    if (!read.ok) {
      throw new ImportFailed(
        read.error === 'unsupported-encoding' ? 'unsupported_encoding' : 'unreadable_file',
      )
    }
    imported = importGedcom(read.file, { newId })
    if (await records.hasRecords(treeId)) throw new ImportFailed('tree_not_empty')

    writing = true
    await records.putMany(
      treeId,
      imported.people.map((record) => ({ type: 'person' as const, record })),
    )
    await records.putMany(
      treeId,
      imported.families.map((record) => ({ type: 'family' as const, record })),
    )
    await records.putMany(
      treeId,
      imported.sources.map((record) => ({ type: 'source' as const, record })),
    )
    await records.putRawRecords(treeId, imported.otherRecords)
    await imports.finish(treeId, importId, imported.report, now())

    log('import_done', {
      counts: imported.report.counts,
      rawRecords: imported.otherRecords.length,
      bytes: bytes.length,
      durationMs: now().getTime() - startedAt.getTime(),
    })
    return 'done'
  } catch (error) {
    const failure = failureOf(error)
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'import_failed',
        treeId,
        importId,
        failure,
        errorType: error instanceof Error ? error.name : typeof error,
        durationMs: now().getTime() - startedAt.getTime(),
      }),
    )
    if (writing && imported) await removeImported(records, treeId, imported)
    await imports.fail(treeId, importId, failure, now())
    return 'failed'
  } finally {
    await files.delete(key)
  }
}

/** Deletes every record the import may have written, so the tree is empty again. */
async function removeImported(records: RecordRepository, treeId: string, imported: ImportedTree) {
  await records.deleteMany(treeId, [
    ...imported.people.map(({ id }) => ({ type: 'person' as const, id })),
    ...imported.families.map(({ id }) => ({ type: 'family' as const, id })),
    ...imported.sources.map(({ id }) => ({ type: 'source' as const, id })),
  ])
  await records.deleteRawRecords(treeId)
}
