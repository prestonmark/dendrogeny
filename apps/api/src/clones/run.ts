import type { CloneFailure, Family, Person, RawGedcom, Source } from '@dendrogeny/domain'
import type { DistinctPair, DistinctRepository } from '../duplicates/repository.ts'
import { DeadlineReachedError, type RecordRepository } from '../records/repository.ts'
import type { CloneRequest } from './event.ts'
import type { CloneRepository } from './repository.ts'
import { CLONE_TIMEOUT_SECONDS, cloneStopAt } from './state.ts'

export interface CloneDependencies {
  records: RecordRepository
  clones: CloneRepository
  /** Who was marked as not the same person, which the copy keeps (#201). */
  distinct: DistinctRepository
  /** The current time; tests may fix it. */
  now?: () => Date
}

/** done or failed: this run moved the job on. skipped: there was nothing for it to do. */
export type CloneOutcome = 'done' | 'failed' | 'skipped'

/** Tries at reading a source that keeps changing. */
const MAX_READ_ATTEMPTS = 3

/** Everything a clone copies, as the source was at one version. */
interface TreeCopy {
  people: Person[]
  families: Family[]
  sources: Source[]
  raw: RawGedcom[]
  distinct: DistinctPair[]
  homePersonId: string | undefined
}

/** The source changed through every try at reading it, or has gone. */
class SourceChangedError extends Error {
  override name = 'SourceChangedError'
}

/**
 * Reads the source without holding it: its state, every record, then its state again. The copy
 * is good only if the version stayed the same and no job held the tree at either end, as imports
 * and clears change records without moving the version until they finish.
 */
async function readSource(
  records: RecordRepository,
  marks: DistinctRepository,
  treeId: string,
): Promise<TreeCopy> {
  for (let attempt = 1; attempt <= MAX_READ_ATTEMPTS; attempt += 1) {
    const before = await records.getTreeState(treeId)
    if (!before || before.busy) break
    const [people, families, sources, raw, distinct] = await Promise.all([
      records.list(treeId, 'person'),
      records.list(treeId, 'family'),
      records.list(treeId, 'source'),
      records.listRawRecords(treeId),
      marks.list(treeId),
    ])
    const after = await records.getTreeState(treeId)
    if (after && !after.busy && after.version === before.version) {
      return { people, families, sources, raw, distinct, homePersonId: after.homePersonId }
    }
  }
  throw new SourceChangedError('The source changed while it was read')
}

function failureOf(error: unknown): CloneFailure {
  if (error instanceof SourceChangedError) return 'source_changed'
  if (error instanceof DeadlineReachedError) return 'timed_out'
  return 'internal_error'
}

/**
 * Copies one tree's records into the new tree its running job is in (ADR 0014): people,
 * families, sources, records kept raw, the home person and who was marked as not the same
 * person, under the same IDs, then finishes
 * the job, freeing the new tree. It stops before the function's timeout, and any failure fails
 * the job and leaves what was written, for the owner to delete with the tree. Only one run of a
 * job ever writes; a job that isn't running, or is past its timeout, is skipped.
 *
 * Logs hold only IDs, counts, codes, durations and error types.
 */
export async function runClone(
  { records, clones, distinct, now = () => new Date() }: CloneDependencies,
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

  try {
    const stopAt = cloneStopAt(job)
    const copy = await readSource(records, distinct, job.sourceTreeId)
    const { people, families, sources, raw, homePersonId } = copy
    await records.putMany(
      treeId,
      [
        ...people.map((record) => ({ type: 'person' as const, record })),
        ...families.map((record) => ({ type: 'family' as const, record })),
        ...sources.map((record) => ({ type: 'source' as const, record })),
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
    log('clone_done', { copied, durationMs: now().getTime() - began.getTime() })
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
