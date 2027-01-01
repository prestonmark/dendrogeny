import { describe, expect, it } from 'vitest'
import type { Conflict } from './api.ts'
import { MAX_CHANGES, parseChangesRequest, type ChangesRequest } from './changes.ts'
import type { HistoryCopy, HistoryEntryDetail, HistoryRecord } from './history.ts'
import {
  MAX_LINKS_PER_MEDIA,
  type Family,
  type Media,
  type Person,
  type Source,
} from './records.ts'
import { restoreRequest, undoRequest, withoutLostMainPhotos } from './undo.ts'

// Building the changes that undo an entry or restore a version (ADR 0014, #198), from the copies
// the history kept. Made-up people only.

const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const ADA = id(1)
const BEA = id(2)
const CAL = id(3)
const UNION = id(101)
const SINGLE = id(102)
const REGISTER = id(201)

const person = (personId: string, given: string, version: number): Person => ({
  id: personId,
  sex: 'unknown',
  names: [{ given }],
  version,
})
const family = (familyId: string, partners: string[], version: number): Family => ({
  id: familyId,
  partners,
  children: [{ personId: CAL, relationships: { [ADA]: 'adopted' } }],
  version,
})

function edit(records: HistoryRecord[], copies: HistoryCopy[]): HistoryEntryDetail {
  return {
    entryId: ENTRY,
    at: '2026-12-30T10:00:00.000Z',
    kind: 'edit',
    by: { kind: 'member' },
    treeVersion: 9,
    records,
    copies,
  }
}

/** A record as a change carries it: without its version. */
function content<T extends { version: number }>(record: T): Omit<T, 'version'> {
  const copy: Partial<T> = { ...record }
  delete copy.version
  return copy as Omit<T, 'version'>
}

describe('undoRequest', () => {
  it('turns a create into a delete, at the version it wrote', () => {
    const detail = edit(
      [{ type: 'person', id: ADA, action: 'create', version: 1 }],
      [{ type: 'person', id: ADA, after: person(ADA, 'Ada', 1) }],
    )
    expect(undoRequest(detail)).toEqual({
      ok: true,
      request: {
        changes: [{ action: 'delete', type: 'person', id: ADA, version: 1 }],
        about: { kind: 'undo', entryId: ENTRY },
      },
    })
  })

  it('puts back the old copy of an update, from the version it wrote', () => {
    const before: Source = { id: REGISTER, title: 'Mossbury banns', version: 4 }
    const detail = edit(
      [{ type: 'source', id: REGISTER, action: 'update', version: 5 }],
      [{ type: 'source', id: REGISTER, before, after: { ...before, title: 'Banns', version: 5 } }],
    )
    expect(undoRequest(detail)).toMatchObject({
      ok: true,
      request: {
        changes: [{ action: 'update', type: 'source', version: 5, record: content(before) }],
      },
    })
  })

  it('puts a deleted person back with their ID, and in their families, updated or deleted with them', () => {
    const ada = person(ADA, 'Ada', 3)
    const union = family(UNION, [ADA, BEA], 6)
    const single: Family = { id: SINGLE, partners: [ADA], children: [], version: 2 }
    const detail = edit(
      [
        { type: 'person', id: ADA, action: 'delete', version: 3 },
        { type: 'family', id: UNION, action: 'update', version: 7 },
        { type: 'family', id: SINGLE, action: 'delete', version: 2 },
      ],
      [
        { type: 'person', id: ADA, before: ada },
        {
          type: 'family',
          id: UNION,
          before: union,
          after: { id: UNION, partners: [BEA], children: [{ personId: CAL }], version: 7 },
        },
        { type: 'family', id: SINGLE, before: single },
      ],
    )
    const undo = undoRequest(detail)
    expect(undo).toEqual({
      ok: true,
      request: {
        changes: [
          // Carries the version deleted, so its versions go on from there.
          { action: 'create', type: 'person', deletedVersion: 3, record: content(ada) },
          { action: 'update', type: 'family', version: 7, record: content(union) },
          { action: 'create', type: 'family', deletedVersion: 2, record: content(single) },
        ],
        about: { kind: 'undo', entryId: ENTRY },
      },
    })
    if (undo.ok) expect(parseChangesRequest(undo.request).success).toBe(true)
  })

  it('refuses a summary entry, which has nothing to put back', () => {
    const { entryId, at, by } = edit([], [])
    expect(undoRequest({ entryId, at, by, kind: 'download', copies: [] })).toEqual({
      ok: false,
      reason: 'summary',
    })
  })

  it.each(['not_kept', 'too_large', 'removed'] as const)(
    'refuses the whole change when one copy is %s',
    (unavailable) => {
      const detail = edit(
        [
          { type: 'person', id: ADA, action: 'create', version: 1 },
          { type: 'person', id: BEA, action: 'update', version: 2 },
        ],
        [
          { type: 'person', id: ADA, after: person(ADA, 'Ada', 1) },
          { type: 'person', id: BEA, unavailable },
        ],
      )
      expect(undoRequest(detail)).toEqual({ ok: false, reason: unavailable })
    },
  )

  it("refuses a change to more records than one request holds, as a source's deletion can be", () => {
    const many = (count: number) =>
      edit(
        Array.from({ length: count }, (_, n) => ({
          type: 'person' as const,
          id: id(n + 1000),
          action: 'create' as const,
          version: 1,
        })),
        Array.from({ length: count }, (_, n) => ({
          type: 'person' as const,
          id: id(n + 1000),
          after: person(id(n + 1000), 'Ada', 1),
        })),
      )
    expect(undoRequest(many(MAX_CHANGES)).ok).toBe(true)
    expect(undoRequest(many(MAX_CHANGES + 1))).toEqual({ ok: false, reason: 'too_many' })
  })
})

describe('restoreRequest', () => {
  const about = { kind: 'restore', entryId: ENTRY, type: 'person', id: ADA }

  it('makes an old copy the next version of the current record', () => {
    const old = person(ADA, 'Ada', 2)
    expect(restoreRequest(ENTRY, 'person', old, { version: 6 })).toEqual({
      changes: [{ action: 'update', type: 'person', version: 6, record: content(old) }],
      about,
    })
  })

  it('makes a deleted record again, its versions going on from the one deleted', () => {
    const old = person(ADA, 'Ada', 2)
    expect(restoreRequest(ENTRY, 'person', old, { deletedVersion: 6 })).toEqual({
      changes: [{ action: 'create', type: 'person', deletedVersion: 6, record: content(old) }],
      about,
    })
  })
})

// Photos and documents (ADR 0015, #233).

describe('undoRequest: a deleted photo', () => {
  it('puts it back with every link it can have, in one request', () => {
    expect(MAX_LINKS_PER_MEDIA).toBe(50)
    const photo: Media = {
      id: id(300),
      fileId: id(301),
      format: 'jpeg',
      size: 1_000,
      width: 20,
      height: 10,
      version: 2,
    }
    const people = Array.from({ length: MAX_LINKS_PER_MEDIA }, (_, n) => ({
      ...person(id(400 + n), 'Ada', 1),
      media: [photo.id],
    }))
    const undo = undoRequest(
      edit(
        [
          { type: 'media', id: photo.id, action: 'delete', version: 2 },
          ...people.map(({ id }) => ({
            type: 'person' as const,
            id,
            action: 'update' as const,
            version: 2,
          })),
        ],
        [
          { type: 'media', id: photo.id, before: photo },
          ...people.map((before) => ({
            type: 'person' as const,
            id: before.id,
            before,
            after: person(before.id, 'Ada', 2),
          })),
        ],
      ),
    )
    if (!undo.ok) throw new Error(undo.reason)
    expect(undo.request.changes).toHaveLength(51)
    expect(undo.request.changes[0]).toEqual({
      action: 'create',
      type: 'media',
      deletedVersion: 2,
      record: content(photo),
    })
    expect(undo.request.changes[1]).toMatchObject({ record: { media: [photo.id] } })
    expect(parseChangesRequest(undo.request).success).toBe(true)
  })
})

// A replaced or removed main photo's file goes after 30 days (#240). That mustn't stop an older
// change from being undone, so the person comes back without it.
describe('withoutLostMainPhotos', () => {
  const mainPhoto = { fileId: id(301), size: 30_000, mediaId: id(302) }
  const withPhoto = (personId: string) => ({
    ...content(person(personId, 'Ada', 1)),
    mainPhoto,
  })
  const request: ChangesRequest = {
    changes: [
      { action: 'create', type: 'person', deletedVersion: 3, record: withPhoto(ADA) },
      { action: 'update', type: 'person', version: 2, record: withPhoto(BEA) },
      { action: 'delete', type: 'person', id: CAL, version: 1 },
    ],
    about: { kind: 'undo', entryId: ENTRY },
  }
  const lost = (personId: string): Conflict => ({
    type: 'person',
    id: personId,
    reason: 'file_missing',
  })

  it('leaves out only those whose files have gone', () => {
    const next = withoutLostMainPhotos(request, [lost(ADA)])
    expect(next).toEqual({
      ...request,
      changes: [
        {
          action: 'create',
          type: 'person',
          deletedVersion: 3,
          record: content(person(ADA, 'Ada', 1)),
        },
        ...request.changes.slice(1),
      ],
    })
    // What it was given is as it was.
    expect(request.changes[0]).toMatchObject({ record: { mainPhoto } })
  })

  it('has nothing to offer when anything else is wrong too, such as a lost photo', () => {
    const changed: Conflict = { type: 'person', id: BEA, reason: 'changed', currentVersion: 4 }
    const photo: Conflict = { type: 'media', id: id(302), reason: 'file_missing' }
    expect(withoutLostMainPhotos(request, [lost(ADA), changed])).toBeUndefined()
    expect(withoutLostMainPhotos(request, [photo])).toBeUndefined()
    expect(withoutLostMainPhotos(request, [])).toBeUndefined()
  })
})
