import { describe, expect, it } from 'vitest'
import {
  HISTORY_PAGE_SIZE,
  RECORD_HISTORY_PAGE_SIZE,
  historyEntryDetailSchema,
  historyEntrySchema,
  historyPageSchema,
  recordHistoryPageSchema,
  type HistoryEditEntry,
} from './history.ts'

// A tree's history as members read it (ADR 0014, #195). Made-up IDs only.

const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const PERSON = '11111111-1111-4111-8111-111111111111'
const FAMILY = '22222222-2222-4222-8222-222222222222'

function edit(overrides: Partial<HistoryEditEntry> = {}): HistoryEditEntry {
  return {
    entryId: ENTRY,
    at: '2026-12-30T10:00:00.000Z',
    kind: 'edit',
    by: { kind: 'member', name: 'Hazel B.' },
    treeVersion: 12,
    records: [
      { type: 'person', id: PERSON, action: 'delete', version: 3 },
      { type: 'family', id: FAMILY, action: 'update', version: 5 },
    ],
    ...overrides,
  }
}

describe('historyEntrySchema', () => {
  it('reads an edit: who, when, the tree version it made, and each record with its action', () => {
    expect(historyEntrySchema.parse(edit())).toEqual(edit())
  })

  it('shows a member by name, by email for owners, as the caller, or as a former member', () => {
    for (const by of [
      { kind: 'member' },
      { kind: 'member', name: 'Hazel B.' },
      { kind: 'member', email: 'hazel@example.com' },
      { kind: 'member', name: 'Hazel B.', email: 'hazel@example.com', you: true },
      { kind: 'former' },
    ]) {
      expect(historyEntrySchema.parse(edit({ by } as Partial<HistoryEditEntry>)).by).toEqual(by)
    }
  })

  it('never gives a user ID, and a former member has no name or email', () => {
    expect(
      historyEntrySchema.safeParse(edit({ by: { kind: 'former', name: 'Hazel B.' } as never }))
        .success,
    ).toBe(false)
    const withUser = { ...edit(), by: { kind: 'member', userId: PERSON } }
    expect(historyEntrySchema.parse(withUser).by).toEqual({ kind: 'member' })
  })

  it('refuses an unknown kind of entry, action or record type', () => {
    expect(historyEntrySchema.safeParse({ ...edit(), kind: 'import' }).success).toBe(false)
    expect(
      historyEntrySchema.safeParse({
        ...edit(),
        records: [{ type: 'person', id: PERSON, action: 'merge', version: 1 }],
      }).success,
    ).toBe(false)
    expect(
      historyEntrySchema.safeParse({
        ...edit(),
        records: [{ type: 'place', id: PERSON, action: 'create', version: 1 }],
      }).success,
    ).toBe(false)
  })
})

describe('historyPageSchema', () => {
  it('reads a page of entries, with a cursor when there may be more', () => {
    const page = { entries: [edit()], nextCursor: 'abc' }
    expect(historyPageSchema.parse(page)).toEqual(page)
    expect(historyPageSchema.parse({ entries: [] })).toEqual({ entries: [] })
  })

  it('holds 50 entries a page', () => {
    expect(HISTORY_PAGE_SIZE).toBe(50)
  })
})

// The copies of each record an entry changed (#196).

const ADA = { id: PERSON, sex: 'female', names: [{ given: 'Ada' }] }
const UNION = { id: FAMILY, partners: [PERSON], children: [] }

describe('historyEntryDetailSchema', () => {
  it('reads an entry with each record’s copies before and after, in the entry’s order', () => {
    const detail = {
      ...edit(),
      copies: [
        { type: 'person', id: PERSON, before: { ...ADA, version: 3 } },
        {
          type: 'family',
          id: FAMILY,
          before: { ...UNION, version: 4 },
          after: { ...UNION, partners: [], version: 5 },
        },
      ],
    }
    expect(historyEntryDetailSchema.parse(detail)).toEqual(detail)
  })

  it('says when a copy was not kept, or is too large to send with the others', () => {
    for (const unavailable of ['not_kept', 'too_large']) {
      const copy = { type: 'person', id: PERSON, unavailable }
      expect(historyEntryDetailSchema.parse({ ...edit(), copies: [copy] }).copies).toEqual([copy])
    }
  })

  it('checks each copy against its record’s schema', () => {
    const copies = [{ type: 'person', id: PERSON, after: { ...UNION, version: 1 } }]
    expect(historyEntryDetailSchema.safeParse({ ...edit(), copies }).success).toBe(false)
  })
})

describe('recordHistoryPageSchema', () => {
  it('reads one record’s changes with their entries, and a cursor when there may be more', () => {
    const page = {
      changes: [
        { entry: edit(), before: { ...ADA, version: 3 } },
        { entry: edit(), before: { ...ADA, version: 2 }, after: { ...ADA, version: 3 } },
      ],
      nextCursor: 'abc',
    }
    expect(recordHistoryPageSchema.parse(page)).toEqual(page)
  })

  it('holds 20 changes a page', () => {
    expect(RECORD_HISTORY_PAGE_SIZE).toBe(20)
  })
})

// Summary entries for actions other than edits (#209).

describe('summary entries', () => {
  const base = { entryId: ENTRY, at: '2026-12-30T10:00:00.000Z', by: { kind: 'member' } }
  const member = { kind: 'member', name: 'Juniper Q.' }
  const counts = { people: 40, families: 15, sources: 3 }
  const IMPORT = '33333333-3333-4333-8333-333333333333'

  it.each([
    { kind: 'home_person', personId: PERSON },
    { kind: 'home_person' },
    { kind: 'rename' },
    { kind: 'member_invited', member, role: 'viewer' },
    { kind: 'member_role', member, role: 'editor' },
    { kind: 'member_removed', member: { kind: 'former' } },
    { kind: 'member_left' },
    { kind: 'import', importId: IMPORT, outcome: 'done', counts },
    { kind: 'import', importId: IMPORT, outcome: 'failed', failure: 'unreadable_file' },
    { kind: 'clear', clearId: IMPORT, outcome: 'done', counts },
    { kind: 'clear', clearId: IMPORT, outcome: 'failed', failure: 'timed_out', deletesTree: true },
    { kind: 'download' },
  ])('reads a $kind entry', (fields) => {
    const entry = { ...base, ...fields }
    expect(historyEntrySchema.parse(entry)).toEqual(entry)
  })

  it('shows the site admin as the site admin, with nothing to identify them', () => {
    const entry = { ...base, kind: 'rename', by: { kind: 'admin' } }
    expect(historyEntrySchema.parse(entry)).toEqual(entry)
    expect(
      historyEntrySchema.safeParse({ ...entry, by: { kind: 'admin', name: 'Hazel B.' } }).success,
    ).toBe(false)
  })

  it('refuses a summary entry without what it needs', () => {
    for (const fields of [
      { kind: 'member_invited', role: 'viewer' },
      { kind: 'member_role', member },
      { kind: 'import', importId: IMPORT },
      { kind: 'clear', clearId: IMPORT, outcome: 'finished' },
    ]) {
      expect(historyEntrySchema.safeParse({ ...base, ...fields }).success).toBe(false)
    }
  })

  it('gives a summary entry no copies', () => {
    const detail = { ...base, kind: 'download', copies: [] }
    expect(historyEntryDetailSchema.parse(detail)).toEqual(detail)
  })
})

// Undo and restore (#198).

describe('an edit that put something back', () => {
  it('says which entry it undid, or which version of a record it restored', () => {
    for (const about of [
      { kind: 'undo', entryId: ENTRY },
      { kind: 'restore', entryId: ENTRY, type: 'person', id: PERSON },
    ]) {
      const entry = { ...edit(), about }
      expect(historyEntrySchema.parse(entry)).toEqual(entry)
    }
  })
})

// Removing one record's history (#211).

describe("a record's history removed", () => {
  it('reads the entry recording it, with the record type and ID only', () => {
    const entry = {
      entryId: ENTRY,
      at: '2026-12-30T10:00:00.000Z',
      by: { kind: 'member' },
      kind: 'history_removed',
      record: { type: 'person', id: PERSON },
    }
    expect(historyEntrySchema.parse(entry)).toEqual(entry)
    expect(historyEntrySchema.safeParse({ ...entry, record: { id: PERSON } }).success).toBe(false)
  })

  it('says a copy was removed, in its entry and in the record’s own history', () => {
    const copy = { type: 'person', id: PERSON, unavailable: 'removed' }
    expect(historyEntryDetailSchema.parse({ ...edit(), copies: [copy] }).copies).toEqual([copy])
    const page = { changes: [{ entry: edit(), removed: true }] }
    expect(recordHistoryPageSchema.parse(page)).toEqual(page)
  })
})

// Cloning a tree (#199).

describe('a clone', () => {
  const base = { entryId: ENTRY, at: '2026-12-30T10:00:00.000Z', by: { kind: 'member' } }

  it.each(['cloned', 'copied_from_tree'])('reads a %s entry', (kind) => {
    expect(historyEntrySchema.parse({ ...base, kind })).toEqual({ ...base, kind })
  })

  it("never passes on the other tree's ID or name", () => {
    const entry = { ...base, kind: 'copied_from_tree', treeId: PERSON, name: 'Test tree' }
    expect(historyEntrySchema.parse(entry)).toEqual({ ...base, kind: 'copied_from_tree' })
  })
})

// Photos and documents (ADR 0015, #233).

describe('the history of a photo', () => {
  // It has all a source needs, an ID, a title and a version, so it must not be read as one.
  const photo = {
    id: '33333333-3333-4333-8333-333333333333',
    fileId: '44444444-4444-4444-8444-444444444444',
    format: 'jpeg',
    size: 1_000,
    width: 20,
    height: 10,
    title: 'The mill',
    version: 1,
  }
  const entry = edit({ records: [{ type: 'media', id: photo.id, action: 'create', version: 1 }] })

  it('keeps every detail in the copies of an entry', () => {
    const detail = { ...entry, copies: [{ type: 'media', id: photo.id, after: photo }] }
    expect(historyEntryDetailSchema.parse(detail)).toEqual(detail)
  })

  it('keeps every detail in the pages of one record', () => {
    const page = { changes: [{ entry, after: photo }] }
    expect(recordHistoryPageSchema.parse(page)).toEqual(page)
  })

  // What the lists of changes say of photos, without reading any copies (#243).
  it('says what happened to each photo in an entry, by IDs and format only', () => {
    const media = [
      { id: photo.id, change: 'unlinked', fileId: photo.fileId, format: 'jpeg' },
      { id: PERSON, change: 'linked', fileId: photo.id, format: 'pdf' },
    ]
    expect(historyEntrySchema.parse({ ...entry, media })).toEqual({ ...entry, media })
    const titled = [{ ...media[0], title: 'The mill' }]
    expect(historyEntrySchema.parse({ ...entry, media: titled })).toEqual({
      ...entry,
      media: media.slice(0, 1),
    })
    const unknown = [{ ...media[0], change: 'seen' }]
    expect(historyEntrySchema.safeParse({ ...entry, media: unknown }).success).toBe(false)
  })
})
