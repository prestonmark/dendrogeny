import { describe, expect, it } from 'vitest'
import {
  importJobSchema,
  importReportSchema,
  MAX_IMPORT_BYTES,
  startImportRequestSchema,
  startImportResponseSchema,
  type ImportJobReport,
} from './imports.ts'

const ID = '00000000-0000-4000-8000-000000000001'
const CREATED = '2026-12-26T10:00:00.000Z'
const STARTED = '2026-12-26T10:01:00.000Z'
const FINISHED = '2026-12-26T10:02:00.000Z'

// Codes and counts only, as packages/gedcom builds it (ADR 0005).
const report: ImportJobReport = {
  counts: { people: 40, families: 15, sources: 3, citations: 12, notes: 5 },
  unusedSharedNotes: 1,
  restrictedRecords: 0,
  droppedChangeStamps: 7,
  keptRaw: [{ tag: '_UID', count: 40 }],
  warnings: [{ code: 'dropped-link', count: 2, lineNumbers: [120, 340] }],
  problems: [{ code: 'bad-level', count: 1, lineNumbers: [9] }],
}

function issueOf(result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) {
  expect(result.success).toBe(false)
  return result.error?.issues.map((issue) => issue.path)
}

describe('startImportRequestSchema', () => {
  it('accepts a size from 1 byte to the largest upload', () => {
    expect(startImportRequestSchema.parse({ size: 1 })).toEqual({ size: 1 })
    expect(startImportRequestSchema.parse({ size: MAX_IMPORT_BYTES })).toEqual({
      size: MAX_IMPORT_BYTES,
    })
  })

  it('allows uploads up to 20 MB', () => {
    expect(MAX_IMPORT_BYTES).toBe(20_000_000)
  })

  it.each([
    ['an empty file', 0],
    ['a negative size', -1],
    ['a fraction', 1.5],
    ['a file over the limit', MAX_IMPORT_BYTES + 1],
    ['a string', '100'],
    ['nothing', undefined],
  ])('refuses %s, at the size', (_, size) => {
    expect(issueOf(startImportRequestSchema.safeParse({ size }))).toEqual([['size']])
  })

  it('refuses unknown fields, such as a file name', () => {
    const result = startImportRequestSchema.safeParse({ size: 10, name: 'family.ged' })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.code)).toEqual(['unrecognized_keys'])
  })
})

describe('startImportResponseSchema', () => {
  it('accepts an import ID, a presigned POST and its expiry', () => {
    const response = {
      importId: ID,
      upload: {
        url: 'https://example-transfers.s3.us-east-2.amazonaws.com/',
        fields: { key: `imports/tree/${ID}`, Policy: 'e30=' },
      },
      expiresAt: CREATED,
    }
    expect(startImportResponseSchema.parse(response)).toEqual(response)
  })

  it('refuses a link that is not a URL', () => {
    const response = { importId: ID, upload: { url: 'nowhere', fields: {} }, expiresAt: CREATED }
    expect(issueOf(startImportResponseSchema.safeParse(response))).toEqual([['upload', 'url']])
  })
})

describe('importReportSchema', () => {
  it('accepts a report of counts, tags, codes and line numbers', () => {
    expect(importReportSchema.parse(report)).toEqual(report)
  })

  it('refuses negative or fractional counts', () => {
    const bad = { ...report, counts: { ...report.counts, people: -1 }, restrictedRecords: 0.5 }
    expect(issueOf(importReportSchema.safeParse(bad))).toEqual([
      ['counts', 'people'],
      ['restrictedRecords'],
    ])
  })
})

describe('importJobSchema', () => {
  it.each([
    ['waiting for its upload', { state: 'waiting', uploadExpiresAt: FINISHED }],
    ['running', { state: 'running', startedAt: STARTED }],
    ['done, with its report', { state: 'done', startedAt: STARTED, finishedAt: FINISHED, report }],
    [
      'failed while running',
      { state: 'failed', startedAt: STARTED, finishedAt: FINISHED, failure: 'unreadable_file' },
    ],
    [
      'failed before it started',
      { state: 'failed', finishedAt: FINISHED, failure: 'not_uploaded' },
    ],
  ])('accepts a job %s', (_, fields) => {
    const job = { id: ID, createdAt: CREATED, ...fields }
    expect(importJobSchema.parse(job)).toEqual(job)
  })

  it.each([
    'unreadable_file',
    'unsupported_encoding',
    'tree_not_empty',
    'file_too_large',
    'record_too_large',
    'not_uploaded',
    'timed_out',
    'internal_error',
  ])('accepts the failure code %s', (failure) => {
    const job = { id: ID, createdAt: CREATED, state: 'failed', finishedAt: FINISHED, failure }
    expect(importJobSchema.safeParse(job).success).toBe(true)
  })

  it('refuses an unknown state or failure code', () => {
    expect(importJobSchema.safeParse({ id: ID, createdAt: CREATED, state: 'paused' }).success).toBe(
      false,
    )
    const job = {
      id: ID,
      createdAt: CREATED,
      state: 'failed',
      finishedAt: FINISHED,
      failure: 'oops',
    }
    expect(importJobSchema.safeParse(job).success).toBe(false)
  })

  it('refuses a finished job without its report', () => {
    const job = {
      id: ID,
      createdAt: CREATED,
      state: 'done',
      startedAt: STARTED,
      finishedAt: FINISHED,
    }
    expect(issueOf(importJobSchema.safeParse(job))).toEqual([['report']])
  })
})
