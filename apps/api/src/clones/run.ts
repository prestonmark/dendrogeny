import {
  FILE_VERSIONS,
  type CloneFailure,
  type Family,
  type Media,
  type Person,
  type RawGedcom,
  type Source,
} from '@dendrogeny/domain'
import type { DistinctPair, DistinctRepository } from '../duplicates/repository.ts'
import type { FileInUse, FileRepository } from '../media/repository.ts'
import { MissingFileError, type MediaStorage } from '../media/storage.ts'
import { TreeChangedError, readUnchanged } from '../records/read-unchanged.ts'
import { DeadlineReachedError, type RecordRepository } from '../records/repository.ts'
import type { CloneRequest } from './event.ts'
import type { CloneRepository } from './repository.ts'
import { CLONE_TIMEOUT_SECONDS, cloneStopAt } from './state.ts'

export interface CloneDependencies {
  records: RecordRepository
  clones: CloneRepository
  /** Who was marked as not the same person, which the copy keeps (#201). */
  distinct: DistinctRepository
  /** Which files each tree has, and where they're kept (ADR 0015). */
  files: FileRepository
  storage: Pick<MediaStorage, 'copy'>
  /** The current time; tests may fix it. */
  now?: () => Date
}

/** done or failed: this run moved the job on. skipped: there was nothing for it to do. */
export type CloneOutcome = 'done' | 'failed' | 'skipped'

/** Everything a clone copies, as the source was at one version. */
interface TreeCopy {
  people: Person[]
  families: Family[]
  sources: Source[]
  media: Media[]
  /** The files its photos and documents use. */
  files: FileInUse[]
  raw: RawGedcom[]
  distinct: DistinctPair[]
  homePersonId: string | undefined
}

/** Reads the source without holding it, as it was at one version. */
async function readSource(
  records: RecordRepository,
  marks: DistinctRepository,
  stored: FileRepository,
  treeId: string,
): Promise<TreeCopy> {
  const { state, data } = await readUnchanged(records, treeId, () =>
    Promise.all([
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
      records.list(treeId, 'source'),
      records.list(treeId, 'media'),
      stored.listInUse(treeId),
      records.listRawRecords(treeId),
      marks.list(treeId),
    ]),
  )
  const [people, families, sources, media, files, raw, distinct] = data
  const { homePersonId } = state
  return { people, families, sources, media, files, raw, distinct, homePersonId }
}

function failureOf(error: unknown): CloneFailure {
  if (error instanceof TreeChangedError) return 'source_changed'
  if (error instanceof DeadlineReachedError) return 'timed_out'
  return 'internal_error'
}

/** How many versions of files are copied at once: each waits on S3, which does the copying. */
const COPY_CONCURRENCY = 40

/**
 * Copies one tree's records into the new tree its running job is in (ADR 0014): people,
 * families, sources, photos and documents with their files, records kept raw, the home person and
 * who was marked as not the same person, under the same IDs, then finishes the job, freeing the
 * new tree. It stops before the function's timeout, and any failure fails the job and leaves what
 * was written, for the owner to delete with the tree. Only one run of a job ever writes; a job
 * that isn't running, or is past its timeout, is skipped.
 *
 * Logs hold only IDs, counts, codes, durations and error types.
 */
export async function runClone(
  { records, clones, distinct, files, storage, now = () => new Date() }: CloneDependencies,
  { treeId, cloneId }: CloneRequest,
): Promise<CloneOutcome> {
  const began = now()
  const log = (event: string, fields: Record<string, unknown> = {}) => {
    console.info(JSON.stringify({ level: 'info', event, treeId, cloneId, ...fields }))
  }

  const job = await clones.get(treeId, cloneId)
  if (job?.state !== 'running') {
    log('clone_skipped', { reason: job === undefined ? 'no_job' : 'finished' })
    return 'skipped'
  }
  if (began.getTime() >= Date.parse(job.startedAt) + CLONE_TIMEOUT_SECONDS * 1000) {
    // Its mark has lapsed, so the tree may be in use.
    log('clone_skipped', { reason: 'timed_out' })
    return 'skipped'
  }
  if (!(await clones.claim(treeId, cloneId, began))) {
    // Another delivery of the same event is running it, or died running it.
    log('clone_skipped', { reason: 'claimed' })
    return 'skipped'
  }

  /**
   * Copies every version of the source's files inside the bucket. The new tree's items say it
   * has them first, so that if this stops part way, deleting the tree deletes those copied.
   */
  async function copyFiles(sourceTreeId: string, inUse: readonly FileInUse[], stopAt: Date) {
    await files.putInUse(treeId, inUse, { stopAt })
    const versions = inUse.flatMap(({ fileId, format }) =>
      (format === 'pdf' ? (['original'] as const) : FILE_VERSIONS).map((version) => ({
        fileId,
        version,
      })),
    )
    // Nothing deletes a file in use, so the source has most likely been cleared or deleted.
    const whyMissing = async (fileId: string, error: Error) => {
      const left = await files.listInUse(sourceTreeId)
      return left.some((file) => file.fileId === fileId)
        ? error
        : new TreeChangedError('The source has lost a file being copied')
    }
    let next = 0
    const worker = async () => {
      for (let one = versions[next++]; one; one = versions[next++]) {
        if (now().getTime() >= stopAt.getTime()) {
          throw new DeadlineReachedError('Stopped at the stop time')
        }
        try {
          await storage.copy({ treeId: sourceTreeId, ...one }, { treeId, ...one })
        } catch (error) {
          // The clone has failed, so the others stop too.
          next = versions.length
          throw error instanceof MissingFileError ? await whyMissing(one.fileId, error) : error
        }
      }
    }
    const count = Math.min(COPY_CONCURRENCY, versions.length)
    const results = await Promise.allSettled(Array.from({ length: count }, worker))
    // Once every copy has ended, so none is made after the job has.
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }

  try {
    const stopAt = cloneStopAt(job)
    const copy = await readSource(records, distinct, files, job.sourceTreeId)
    const { people, families, sources, media, raw, homePersonId } = copy
    // Before the photos themselves, so none is ever there without its file.
    await copyFiles(job.sourceTreeId, copy.files, stopAt)
    await records.putMany(
      treeId,
      [
        ...people.map((record) => ({ type: 'person' as const, record })),
        ...families.map((record) => ({ type: 'family' as const, record })),
        ...sources.map((record) => ({ type: 'source' as const, record })),
        ...media.map((record) => ({ type: 'media' as const, record })),
      ],
      { stopAt },
    )
    await records.putRawRecords(treeId, raw, { stopAt })
    await distinct.putMany(treeId, copy.distinct)

    const copied = {
      people: people.length,
      families: families.length,
      sources: sources.length,
      rawRecords: raw.length,
    }
    await clones.finish(treeId, cloneId, { copied, homePersonId }, now())
    log('clone_done', {
      copied,
      files: copy.files.length,
      durationMs: now().getTime() - began.getTime(),
    })
    return 'done'
  } catch (error) {
    const failure = failureOf(error)
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'clone_failed',
        treeId,
        cloneId,
        failure,
        errorType: error instanceof Error ? error.name : typeof error,
        durationMs: now().getTime() - began.getTime(),
      }),
    )
    await clones.fail(treeId, cloneId, failure, now())
    return 'failed'
  }
}
