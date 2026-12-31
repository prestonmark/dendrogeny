import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { importJobSchema, importReportSchema, type ImportJobReport } from '@dendrogeny/domain'
import { importGedcom, readGedcom } from '@dendrogeny/gedcom'
import { describe, expect, it } from 'vitest'
import type { StoredImportJob } from './repository.ts'
import {
  blocksNewImport,
  IMPORT_TIMEOUT_SECONDS,
  jobAsSeen,
  PROPOSAL_DAYS,
  UPLOAD_LINK_SECONDS,
} from './state.ts'

const CREATED = new Date('2026-12-26T10:00:00.000Z')
const at = (seconds: number) => new Date(CREATED.getTime() + seconds * 1000)
const iso = (seconds: number) => at(seconds).toISOString()

const report: ImportJobReport = {
  counts: { people: 1, families: 0, sources: 0, citations: 0, notes: 0 },
  unusedSharedNotes: 0,
  restrictedRecords: 0,
  droppedChangeStamps: 0,
  keptRaw: [],
  warnings: [],
  problems: [],
}

function stored(fields: Partial<StoredImportJob> & Pick<StoredImportJob, 'state'>) {
  return {
    treeId: randomUUID(),
    id: randomUUID(),
    createdBy: 'owner-1',
    size: 1234,
    createdAt: iso(0),
    ...fields,
  } as StoredImportJob
}

const waiting = () => stored({ state: 'waiting', uploadExpiresAt: iso(UPLOAD_LINK_SECONDS) })
const running = () => stored({ state: 'running', startedAt: iso(60) })

describe('the limits', () => {
  it('gives an upload link 15 minutes, and an import 5', () => {
    expect(UPLOAD_LINK_SECONDS).toBe(15 * 60)
    expect(IMPORT_TIMEOUT_SECONDS).toBe(5 * 60)
  })
})

describe('jobAsSeen', () => {
  it('shows the job without the tree, who started it or the size', () => {
    const job = waiting()
    expect(jobAsSeen(job, at(1))).toEqual({
      id: job.id,
      state: 'waiting',
      createdAt: iso(0),
      uploadExpiresAt: iso(UPLOAD_LINK_SECONDS),
    })
  })

  it('reports a job whose upload link has expired as failed with not_uploaded', () => {
    const job = waiting()
    expect(jobAsSeen(job, at(UPLOAD_LINK_SECONDS - 1)).state).toBe('waiting')
    expect(jobAsSeen(job, at(UPLOAD_LINK_SECONDS))).toEqual({
      id: job.id,
      state: 'failed',
      createdAt: iso(0),
      finishedAt: iso(UPLOAD_LINK_SECONDS),
      failure: 'not_uploaded',
    })
  })

  it('reports a run past the import timeout as failed with timed_out', () => {
    const job = running()
    expect(jobAsSeen(job, at(60 + IMPORT_TIMEOUT_SECONDS - 1)).state).toBe('running')
    expect(jobAsSeen(job, at(60 + IMPORT_TIMEOUT_SECONDS))).toEqual({
      id: job.id,
      state: 'failed',
      createdAt: iso(0),
      startedAt: iso(60),
      finishedAt: iso(60 + IMPORT_TIMEOUT_SECONDS),
      failure: 'timed_out',
    })
  })

  it('shows finished jobs as they are, however old', () => {
    const done = stored({ state: 'done', startedAt: iso(60), finishedAt: iso(90), report })
    const failed = stored({ state: 'failed', finishedAt: iso(90), failure: 'unreadable_file' })
    const later = at(365 * 24 * 60 * 60)
    expect(jobAsSeen(done, later)).toEqual({
      id: done.id,
      state: 'done',
      createdAt: iso(0),
      startedAt: iso(60),
      finishedAt: iso(90),
      report,
    })
    expect(jobAsSeen(failed, later)).toMatchObject({ state: 'failed', failure: 'unreadable_file' })
  })

  it('always gives a job the response schema accepts', () => {
    for (const job of [waiting(), running()]) {
      for (const now of [at(1), at(10_000)]) {
        expect(importJobSchema.safeParse(jobAsSeen(job, now)).success).toBe(true)
      }
    }
  })
})

describe('blocksNewImport', () => {
  it('blocks while a job waits for its upload or runs, until its time is up', () => {
    expect(blocksNewImport(waiting(), at(1))).toBe(true)
    expect(blocksNewImport(waiting(), at(UPLOAD_LINK_SECONDS))).toBe(false)
    expect(blocksNewImport(running(), at(61))).toBe(true)
    expect(blocksNewImport(running(), at(60 + IMPORT_TIMEOUT_SECONDS))).toBe(false)
  })

  it("doesn't block once a job is done or failed", () => {
    const done = stored({ state: 'done', startedAt: iso(60), finishedAt: iso(90), report })
    const failed = stored({ state: 'failed', finishedAt: iso(90), failure: 'internal_error' })
    expect(blocksNewImport(done, at(91))).toBe(false)
    expect(blocksNewImport(failed, at(91))).toBe(false)
  })
})

describe('a merged import (#202)', () => {
  const EXPIRES = PROPOSAL_DAYS * 24 * 60 * 60
  const matching = () => stored({ state: 'matching', startedAt: iso(60) })
  const applying = () => stored({ state: 'applying', startedAt: iso(60) })
  const review = () =>
    stored({
      state: 'review',
      matchedAt: iso(90),
      expiresAt: iso(EXPIRES),
      treeVersion: 3,
      counts: {
        people: { sure: 1, likely: 0, possible: 0, new: 0 },
        differing: 0,
        families: 0,
        sources: { matched: 0, new: 0 },
      },
    })

  it('keeps a proposal for a week', () => {
    expect(PROPOSAL_DAYS).toBe(7)
  })

  it.each([
    ['matching', matching],
    ['applying', applying],
  ])('reports %s past the timeout as failed with timed_out', (state, job) => {
    expect(jobAsSeen(job(), at(61)).state).toBe(state)
    expect(jobAsSeen(job(), at(60 + IMPORT_TIMEOUT_SECONDS))).toMatchObject({
      state: 'failed',
      failure: 'timed_out',
      finishedAt: iso(60 + IMPORT_TIMEOUT_SECONDS),
    })
  })

  it('reports a review past its time as failed with expired', () => {
    expect(jobAsSeen(review(), at(EXPIRES - 1)).state).toBe('review')
    expect(jobAsSeen(review(), at(EXPIRES))).toMatchObject({
      state: 'failed',
      failure: 'expired',
      finishedAt: iso(EXPIRES),
    })
  })

  it('blocks a new import while it matches or is applied, but not while it waits for review', () => {
    expect(blocksNewImport(matching(), at(61))).toBe(true)
    expect(blocksNewImport(applying(), at(61))).toBe(true)
    expect(blocksNewImport(review(), at(100))).toBe(false)
  })
})

describe("packages/gedcom's report", () => {
  it('fits the stored report schema, for the synthetic sample family', async () => {
    const bytes = await readFile(
      new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
    )
    const read = readGedcom(bytes)
    if (!read.ok) throw new Error('The sample family should read')
    const { report: built } = importGedcom(read.file, { newId: randomUUID })
    expect(importReportSchema.parse(built)).toEqual(built)
  })
})
