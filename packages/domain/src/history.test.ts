import { describe, expect, it } from 'vitest'
import {
  HISTORY_PAGE_SIZE,
  historyEntrySchema,
  historyPageSchema,
  type HistoryEntry,
} from './history.ts'

// A tree's history as members read it (ADR 0014, #195). Made-up IDs only.

const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const PERSON = '11111111-1111-4111-8111-111111111111'
const FAMILY = '22222222-2222-4222-8222-222222222222'

function edit(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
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
      expect(historyEntrySchema.parse(edit({ by } as Partial<HistoryEntry>)).by).toEqual(by)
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
