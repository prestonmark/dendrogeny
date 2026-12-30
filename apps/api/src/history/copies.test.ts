import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { MAX_COPY_ITEM_BYTES, copyItems, readCopy } from './copies.ts'

// How a record's copies before and after an entry are kept (ADR 0014, #196): compressed, in
// one item when they fit and two when they don't. Made-up records only (CLAUDE.md).

const TREE = '11111111-1111-4111-8111-111111111111'
const PERSON = '22222222-2222-4222-8222-222222222222'
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const SEQUENCE = '000000000000000000042'
const KEY = { type: 'person' as const, id: PERSON }

const ada = { sex: 'female', names: [{ given: 'Ada' }] }
const adaBrown = { sex: 'female', names: [{ given: 'Ada', surname: 'Brown' }] }

/** A stored record's data that gzip can hardly shrink: notes of random text. */
function incompressible(bytes: number): string {
  const notes = Array.from({ length: Math.ceil(bytes / 20_000) }, () =>
    randomBytes(15_000).toString('base64'),
  )
  return JSON.stringify({ title: 'Register', notes })
}

describe('copyItems', () => {
  it('keeps both copies in one compressed item under the entry, with the stream position', () => {
    const items = copyItems(
      TREE,
      ENTRY,
      KEY,
      {
        before: { version: 1, data: JSON.stringify(ada) },
        after: { version: 2, data: JSON.stringify(adaBrown) },
      },
      SEQUENCE,
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      PK: `HIST#${TREE}`,
      SK: `RECORD#person#${PERSON}#${ENTRY}`,
      entryId: ENTRY,
      type: 'person',
      id: PERSON,
      sequence: SEQUENCE,
    })
    expect(items[0]?.copy).toBeInstanceOf(Uint8Array)
    // Compressed, never the record's text as it is.
    expect(JSON.stringify(items[0])).not.toContain('Brown')
  })

  it('keeps the copies in two items when together they are too large for one', () => {
    const items = copyItems(
      TREE,
      ENTRY,
      { type: 'source', id: PERSON },
      {
        before: { version: 1, data: incompressible(270_000) },
        after: { version: 2, data: incompressible(270_000) },
      },
      SEQUENCE,
    )
    expect(items.map((item) => item.SK)).toEqual([
      `RECORD#source#${PERSON}#${ENTRY}#before`,
      `RECORD#source#${PERSON}#${ENTRY}#after`,
    ])
    for (const item of items) {
      expect((item.copy as Uint8Array).byteLength).toBeLessThan(MAX_COPY_ITEM_BYTES)
      expect(item.sequence).toBe(SEQUENCE)
    }
  })

  it('keeps one copy alone for a record created or deleted', () => {
    const created = copyItems(TREE, ENTRY, KEY, { after: { version: 1, data: '{}' } }, SEQUENCE)
    const deleted = copyItems(TREE, ENTRY, KEY, { before: { version: 3, data: '{}' } }, SEQUENCE)
    expect(created).toHaveLength(1)
    expect(deleted).toHaveLength(1)
  })

  it('gives the same items for the same copies, so saving them again changes nothing', () => {
    const copies = { after: { version: 1, data: JSON.stringify(ada) } }
    expect(copyItems(TREE, ENTRY, KEY, copies, SEQUENCE)).toEqual(
      copyItems(TREE, ENTRY, KEY, copies, SEQUENCE),
    )
  })
})

describe('readCopy', () => {
  it('reads the records back, each with its version', () => {
    const items = copyItems(
      TREE,
      ENTRY,
      KEY,
      {
        before: { version: 1, data: JSON.stringify(ada) },
        after: { version: 2, data: JSON.stringify(adaBrown) },
      },
      SEQUENCE,
    )
    expect(readCopy(KEY, items)).toEqual({
      before: { ...ada, id: PERSON, version: 1 },
      after: { ...adaBrown, id: PERSON, version: 2 },
      bytes: JSON.stringify(ada).length + JSON.stringify(adaBrown).length,
    })
  })

  it('reads copies kept in two items, in either order', () => {
    const before = incompressible(270_000)
    const after = incompressible(270_000)
    const items = copyItems(
      TREE,
      ENTRY,
      { type: 'source', id: PERSON },
      { before: { version: 1, data: before }, after: { version: 2, data: after } },
      SEQUENCE,
    )
    const copy = readCopy({ type: 'source', id: PERSON }, [...items].reverse())
    const notesOf = (data: string) => (JSON.parse(data) as { notes: string[] }).notes
    expect(copy?.before).toMatchObject({ id: PERSON, version: 1, notes: notesOf(before) })
    expect(copy?.after).toMatchObject({ id: PERSON, version: 2, notes: notesOf(after) })
  })

  it('reads nothing from no items', () => {
    expect(readCopy(KEY, [])).toBeUndefined()
  })
})
