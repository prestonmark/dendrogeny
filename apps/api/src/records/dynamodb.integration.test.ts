import { randomUUID } from 'node:crypto'
import {
  parseDate,
  type Family,
  type Person,
  type RawGedcom,
  type Source,
} from '@dendrogeny/domain'
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createTestTable } from '../testing/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import { createDynamoRecordRepository } from './dynamodb.ts'
import {
  ChangeTooLargeError,
  ConflictError,
  DuplicateWriteError,
  InvalidRecordError,
  InvalidStoredRecordError,
  MAX_RECORD_BYTES,
  RawRecordTooLargeError,
  RecordTooLargeError,
  TreeNotFoundError,
  type Unversioned,
} from './repository.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const records = createDynamoRecordRepository(table)
const trees = createDynamoTreeRepository(table)

/** A new, empty tree, so tests in this file don't meet. */
async function newTree(): Promise<string> {
  const treeId = randomUUID()
  await trees.createTreeWithOwner(
    { treeId, name: 'Test tree' },
    { treeId, userId: randomUUID(), role: 'owner' },
  )
  return treeId
}

// Made-up records (CLAUDE.md: no real people).

function person(overrides: Partial<Unversioned<Person>> = {}): Unversioned<Person> {
  return {
    id: randomUUID(),
    sex: 'female',
    names: [{ given: 'Ada', surname: 'Example' }],
    ...overrides,
  }
}

function family(partners: string[], children: string[] = []): Unversioned<Family> {
  return { id: randomUUID(), partners, children: children.map((personId) => ({ personId })) }
}

function source(overrides: Partial<Unversioned<Source>> = {}): Unversioned<Source> {
  return { id: randomUUID(), title: 'Parish register', ...overrides }
}

/** Raw GEDCOM nested deeper than DynamoDB's 32 levels for maps and lists. */
function deepRaw(depth: number): RawGedcom {
  let node: RawGedcom = { tag: '_DEEP', value: 'bottom', children: [] }
  for (let level = 1; level < depth; level += 1) node = { tag: '_DEEP', children: [node] }
  return node
}

/** Text of a given size in UTF-8 bytes, with characters that take more than one byte. */
function textOfBytes(bytes: number): string {
  return 'é'.repeat(Math.floor(bytes / 2))
}

/** Notes of 30,000 bytes each: within the schema's 20,000 characters, but adding up. */
function notes(count: number): string[] {
  return Array.from({ length: count }, () => textOfBytes(30_000))
}

describe('round trips, against DynamoDB Local', () => {
  it('stores and reads back each type of record, at version 1', async () => {
    const treeId = await newTree()
    const ada = person({
      gedcomId: 'I1',
      events: [{ type: 'birth', date: parseDate('ABT 1900').date, place: { name: 'A village' } }],
      notes: ['A note'],
      raw: [deepRaw(40)],
    })
    const bo = person({ sex: 'male', names: [] })
    const register = source({ author: 'A clerk', repository: { name: 'An archive' } })
    const union = family([ada.id, bo.id])
    union.events = [{ type: 'marriage', citations: [{ sourceId: register.id, page: 'p. 4' }] }]

    await records.write(treeId, [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'person', record: bo },
      { action: 'create', type: 'source', record: register },
      { action: 'create', type: 'family', record: union },
    ])

    expect(await records.get(treeId, 'person', ada.id)).toEqual({ ...ada, version: 1 })
    expect(await records.get(treeId, 'person', bo.id)).toEqual({ ...bo, version: 1 })
    expect(await records.get(treeId, 'source', register.id)).toEqual({ ...register, version: 1 })
    expect(await records.get(treeId, 'family', union.id)).toEqual({ ...union, version: 1 })
  })

  it('lists every record of one type, and only that type', async () => {
    const treeId = await newTree()
    const people = [person(), person(), person()]
    const register = source()
    await records.write(treeId, [
      ...people.map((record) => ({ action: 'create' as const, type: 'person' as const, record })),
      { action: 'create', type: 'source', record: register },
    ])

    const listed = await records.list(treeId, 'person')
    expect(listed.map((record) => record.id).sort()).toEqual(people.map((p) => p.id).sort())
    expect(await records.list(treeId, 'source')).toEqual([{ ...register, version: 1 }])
    expect(await records.list(treeId, 'family')).toEqual([])
  })

  it('lists past the 1 MB a single DynamoDB query returns', async () => {
    const treeId = await newTree()
    const sources = Array.from({ length: 40 }, () => source({ text: textOfBytes(30_000) }))
    await records.putMany(
      treeId,
      sources.map((record) => ({ type: 'source', record })),
    )

    expect(await records.list(treeId, 'source')).toHaveLength(40)
  })

  it("never returns one tree's records for another", async () => {
    const treeId = await newTree()
    const otherTreeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])

    expect(await records.get(otherTreeId, 'person', ada.id)).toBeUndefined()
    expect(await records.list(otherTreeId, 'person')).toEqual([])
    expect(await records.get(treeId, 'family', ada.id)).toBeUndefined()
  })
})

describe('versions and conflicts, against DynamoDB Local', () => {
  it('updates a record from its current version, giving it the next', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])

    const renamed = { ...ada, names: [{ given: 'Ada', surname: 'Renamed' }] }
    const result = await records.write(treeId, [
      { action: 'update', type: 'person', version: 1, record: renamed },
    ])

    expect(result.records).toEqual([{ type: 'person', id: ada.id, version: 2 }])
    expect(await records.get(treeId, 'person', ada.id)).toEqual({ ...renamed, version: 2 })
  })

  it('refuses an update from a stale version, with the current version, and keeps the record', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])
    const first = { ...ada, sex: 'other' as const }
    await records.write(treeId, [{ action: 'update', type: 'person', version: 1, record: first }])

    const error = await records
      .write(treeId, [{ action: 'update', type: 'person', version: 1, record: { ...ada } }])
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ConflictError)
    expect((error as ConflictError).conflicts).toEqual([
      { type: 'person', id: ada.id, reason: 'changed', currentVersion: 2 },
    ])
    expect(await records.get(treeId, 'person', ada.id)).toEqual({ ...first, version: 2 })
  })

  it('deletes a record from its current version', async () => {
    const treeId = await newTree()
    const register = source()
    await records.write(treeId, [{ action: 'create', type: 'source', record: register }])

    const result = await records.write(treeId, [
      { action: 'delete', type: 'source', id: register.id, version: 1 },
    ])

    expect(result.records).toEqual([{ type: 'source', id: register.id, deleted: true }])
    expect(await records.get(treeId, 'source', register.id)).toBeUndefined()
  })

  it.each([
    ['a stale version', 7, 'changed', 1],
    ['a record that has gone', undefined, 'deleted', undefined],
  ] as const)('refuses to delete from %s', async (_, version, reason, currentVersion) => {
    const treeId = await newTree()
    const register = source()
    if (version !== undefined) {
      await records.write(treeId, [{ action: 'create', type: 'source', record: register }])
    }

    const error = await records
      .write(treeId, [{ action: 'delete', type: 'source', id: register.id, version: version ?? 1 }])
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ConflictError)
    expect((error as ConflictError).conflicts).toEqual([
      { type: 'source', id: register.id, reason, ...(currentVersion && { currentVersion }) },
    ])
  })

  it('refuses to create a record whose ID exists', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])

    const error = await records
      .write(treeId, [{ action: 'create', type: 'person', record: { ...ada, sex: 'male' } }])
      .catch((caught: unknown) => caught)

    expect((error as ConflictError).conflicts).toEqual([
      { type: 'person', id: ada.id, reason: 'exists', currentVersion: 1 },
    ])
    expect((await records.get(treeId, 'person', ada.id))?.sex).toBe('female')
  })

  it('refuses a write that needs a record which does not exist', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])
    const missingId = randomUUID()
    const union = family([ada.id, missingId])

    const error = await records
      .write(treeId, [{ action: 'create', type: 'family', record: union }], {
        requireExisting: [
          { type: 'person', id: ada.id },
          { type: 'person', id: missingId },
        ],
      })
      .catch((caught: unknown) => caught)

    expect((error as ConflictError).conflicts).toEqual([
      { type: 'person', id: missingId, reason: 'missing' },
    ])
    expect(await records.get(treeId, 'family', union.id)).toBeUndefined()
  })

  it('writes nothing when any part of a write conflicts', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])
    const bo = person()

    await expect(
      records.write(treeId, [
        { action: 'create', type: 'person', record: bo },
        { action: 'update', type: 'person', version: 5, record: ada },
      ]),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(await records.get(treeId, 'person', bo.id)).toBeUndefined()
  })

  it('lists every conflict in one write', async () => {
    const treeId = await newTree()
    const ada = person()
    const bo = person()
    await records.write(treeId, [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'person', record: bo },
    ])

    const error = await records
      .write(treeId, [
        { action: 'update', type: 'person', version: 3, record: ada },
        { action: 'delete', type: 'person', id: bo.id, version: 2 },
      ])
      .catch((caught: unknown) => caught)

    expect((error as ConflictError).conflicts).toEqual([
      { type: 'person', id: ada.id, reason: 'changed', currentVersion: 1 },
      { type: 'person', id: bo.id, reason: 'changed', currentVersion: 1 },
    ])
  })
})

describe('the tree version, against DynamoDB Local', () => {
  it('goes up by one with every write, however many records it changes', async () => {
    const treeId = await newTree()
    expect(await records.getTreeVersion(treeId)).toBe(0)

    const first = await records.write(treeId, [
      { action: 'create', type: 'person', record: person() },
      { action: 'create', type: 'person', record: person() },
    ])
    expect(first.treeVersion).toBe(1)
    const second = await records.write(treeId, [
      { action: 'create', type: 'source', record: source() },
    ])
    expect(second.treeVersion).toBe(2)
    expect(await records.getTreeVersion(treeId)).toBe(2)
  })

  it('stays the same when a write fails', async () => {
    const treeId = await newTree()
    await expect(
      records.write(treeId, [{ action: 'delete', type: 'person', id: randomUUID(), version: 1 }]),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(await records.getTreeVersion(treeId)).toBe(0)
  })

  it('lets writes to different records of one tree at the same time all succeed', async () => {
    const treeId = await newTree()
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        records.write(treeId, [{ action: 'create', type: 'person', record: person() }]),
      ),
    )

    expect(results.map((result) => result.treeVersion).sort()).toEqual([1, 2, 3, 4, 5])
    expect(await records.getTreeVersion(treeId)).toBe(5)
    expect(await records.list(treeId, 'person')).toHaveLength(5)
  })

  it('refuses a write made from a tree version that is no longer current', async () => {
    const treeId = await newTree()
    await records.write(treeId, [{ action: 'create', type: 'person', record: person() }])
    const ada = person()

    const error = await records
      .write(treeId, [{ action: 'create', type: 'person', record: ada }], { treeVersion: 0 })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ConflictError)
    expect((error as ConflictError).treeChanged).toBe(true)
    expect((error as ConflictError).conflicts).toEqual([])
    expect(await records.get(treeId, 'person', ada.id)).toBeUndefined()
    expect(await records.getTreeVersion(treeId)).toBe(1)
  })

  it('accepts a write made from the current tree version', async () => {
    const treeId = await newTree()
    const result = await records.write(
      treeId,
      [{ action: 'create', type: 'person', record: person() }],
      { treeVersion: 0 },
    )
    expect(result.treeVersion).toBe(1)
  })

  it("refuses to write to a tree that doesn't exist", async () => {
    const treeId = randomUUID()
    await expect(
      records.write(treeId, [{ action: 'create', type: 'person', record: person() }]),
    ).rejects.toBeInstanceOf(TreeNotFoundError)
    expect(await records.getTreeVersion(treeId)).toBeUndefined()
    expect(await records.list(treeId, 'person')).toEqual([])
  })

  it('is not changed by batch puts and deletes, which the import job accounts for', async () => {
    const treeId = await newTree()
    const people = [person(), person()]
    await records.putMany(
      treeId,
      people.map((record) => ({ type: 'person', record })),
    )
    expect(await records.get(treeId, 'person', people[0]?.id ?? '')).toEqual({
      ...people[0],
      version: 1,
    })
    await records.deleteMany(
      treeId,
      people.map(({ id }) => ({ type: 'person', id })),
    )

    expect(await records.list(treeId, 'person')).toEqual([])
    expect(await records.getTreeVersion(treeId)).toBe(0)
  })
})

describe('validation and limits, against DynamoDB Local', () => {
  it('refuses a record that fails its schema, giving paths but no values', async () => {
    const treeId = await newTree()
    const ada = person()
    const broken = { ...family([ada.id]), children: [{ personId: ada.id }] }
    const named = person({ names: [{ given: 'Zebedee', surname: 'x'.repeat(600) }] })

    const familyError = await records
      .write(treeId, [{ action: 'create', type: 'family', record: broken }])
      .catch((caught: unknown) => caught)
    expect(familyError).toBeInstanceOf(InvalidRecordError)
    expect((familyError as InvalidRecordError).key).toEqual({ type: 'family', id: broken.id })
    expect((familyError as InvalidRecordError).issues).toEqual([
      { path: ['children', 0, 'personId'], code: 'custom' },
    ])

    const personError = await records
      .write(treeId, [{ action: 'create', type: 'person', record: named }])
      .catch((caught: unknown) => caught)
    expect((personError as InvalidRecordError).issues).toEqual([
      { path: ['names', 0, 'surname'], code: 'too_big' },
    ])
    expect(JSON.stringify(personError)).not.toContain('Zebedee')
    expect((personError as Error).message).not.toContain('Zebedee')

    expect(await records.getTreeVersion(treeId)).toBe(0)
  })

  it('refuses a record over the size limit, and stores one just under it', async () => {
    const treeId = await newTree()
    const big = person({ notes: notes(Math.ceil(MAX_RECORD_BYTES / 30_000) + 1) })
    const fits = person({ notes: notes(Math.floor(MAX_RECORD_BYTES / 30_000) - 1) })

    const error = await records
      .write(treeId, [{ action: 'create', type: 'person', record: big }])
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(RecordTooLargeError)
    expect((error as RecordTooLargeError).key).toEqual({ type: 'person', id: big.id })
    expect((error as RecordTooLargeError).bytes).toBeGreaterThan(MAX_RECORD_BYTES)
    expect(await records.get(treeId, 'person', big.id)).toBeUndefined()

    await records.write(treeId, [{ action: 'create', type: 'person', record: fits }])
    expect((await records.get(treeId, 'person', fits.id))?.notes).toHaveLength(
      fits.notes?.length ?? 0,
    )
  })

  it('refuses a record over the size limit in a batch put too', async () => {
    const treeId = await newTree()
    const big = source({ notes: notes(Math.ceil(MAX_RECORD_BYTES / 30_000) + 1) })
    await expect(records.putMany(treeId, [{ type: 'source', record: big }])).rejects.toBeInstanceOf(
      RecordTooLargeError,
    )
  })

  it('takes 99 records in one write, with the tree version as the hundredth item', async () => {
    const treeId = await newTree()
    const writes = Array.from({ length: 99 }, () => ({
      action: 'create' as const,
      type: 'person' as const,
      record: person(),
    }))
    await records.write(treeId, writes)
    expect(await records.list(treeId, 'person')).toHaveLength(99)
  })

  it('refuses a write needing more than 100 transaction items, counting required records', async () => {
    const treeId = await newTree()
    const writes = Array.from({ length: 98 }, () => ({
      action: 'create' as const,
      type: 'person' as const,
      record: person(),
    }))
    const requireExisting = [
      { type: 'person' as const, id: randomUUID() },
      { type: 'person' as const, id: randomUUID() },
    ]

    await expect(records.write(treeId, writes, { requireExisting })).rejects.toBeInstanceOf(
      ChangeTooLargeError,
    )
    expect(await records.list(treeId, 'person')).toEqual([])
  })

  it('refuses a write whose records add up to more than a transaction holds', async () => {
    const treeId = await newTree()
    // 16 records of 270 KB: each within the record limit, 4.3 MB together.
    const writes = Array.from({ length: 16 }, () => ({
      action: 'create' as const,
      type: 'source' as const,
      record: source({ notes: notes(9) }),
    }))
    await expect(records.write(treeId, writes)).rejects.toBeInstanceOf(ChangeTooLargeError)
  })

  it('refuses a write that names one record twice', async () => {
    const treeId = await newTree()
    const ada = person()
    await expect(
      records.write(treeId, [
        { action: 'create', type: 'person', record: ada },
        { action: 'delete', type: 'person', id: ada.id, version: 1 },
      ]),
    ).rejects.toBeInstanceOf(DuplicateWriteError)
  })

  it("doesn't separately check a required record that the write itself changes", async () => {
    const treeId = await newTree()
    const ada = person()
    const union = family([ada.id])
    await records.write(
      treeId,
      [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'family', record: union },
      ],
      { requireExisting: [{ type: 'person', id: ada.id }] },
    )
    expect(await records.get(treeId, 'family', union.id)).toBeDefined()
  })

  it('reports a stored record that fails its schema by type and ID only', async () => {
    const treeId = await newTree()
    const id = randomUUID()
    await table.client.send(
      new PutCommand({
        TableName: table.tableName,
        Item: {
          PK: `TREE#${treeId}`,
          SK: `PERSON#${id}`,
          version: 1,
          data: JSON.stringify({ id, sex: 'robot', names: [{ given: 'Zebedee' }] }),
        },
      }),
    )

    const error = await records.get(treeId, 'person', id).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(InvalidStoredRecordError)
    expect((error as InvalidStoredRecordError).key).toEqual({ type: 'person', id })
    expect((error as Error).message).not.toContain('Zebedee')
    await expect(records.list(treeId, 'person')).rejects.toBeInstanceOf(InvalidStoredRecordError)
  })
})

describe('records kept raw, against DynamoDB Local', () => {
  // Made-up repository and submitter records, as importGedcom keeps them (ADR 0008).
  const repository: RawGedcom = {
    tag: 'REPO',
    xref: '@R1@',
    children: [{ tag: 'NAME', value: 'County archive', children: [] }],
  }
  const submitter: RawGedcom = {
    tag: 'SUBM',
    xref: '@U1@',
    children: [{ tag: 'NAME', value: 'A clerk', children: [] }],
  }

  it('stores them in order, and reads them back in that order', async () => {
    const treeId = await newTree()
    const many = Array.from({ length: 30 }, (_, index) => ({
      tag: '_EXT',
      value: String(index),
      children: [],
    }))
    await records.putRawRecords(treeId, [repository, ...many, submitter])
    expect(await records.listRawRecords(treeId)).toEqual([repository, ...many, submitter])
    expect(await records.listRawRecords(await newTree())).toEqual([])
  })

  it('keeps raw GEDCOM nested deeper than DynamoDB allows', async () => {
    const treeId = await newTree()
    await records.putRawRecords(treeId, [deepRaw(40)])
    expect(await records.listRawRecords(treeId)).toEqual([deepRaw(40)])
  })

  it('counts them as records, so an import needs them gone too', async () => {
    const treeId = await newTree()
    await records.putRawRecords(treeId, [submitter])
    expect(await records.hasRecords(treeId)).toBe(true)
  })

  it('deletes them all, and only this tree’s', async () => {
    const treeId = await newTree()
    const otherId = await newTree()
    await records.putRawRecords(treeId, [repository, submitter])
    await records.putRawRecords(otherId, [submitter])
    await records.deleteRawRecords(treeId)

    expect(await records.listRawRecords(treeId)).toEqual([])
    expect(await records.listRawRecords(otherId)).toEqual([submitter])
  })

  it('refuses one too large to store, with RawRecordTooLargeError', async () => {
    const treeId = await newTree()
    // Within the schema's text limits, but more than a record may hold in all.
    const huge: RawGedcom = {
      tag: 'OBJE',
      children: Array.from({ length: Math.ceil(MAX_RECORD_BYTES / 30_000) + 1 }, () => ({
        tag: 'NOTE',
        value: textOfBytes(30_000),
        children: [],
      })),
    }
    await expect(records.putRawRecords(treeId, [huge])).rejects.toBeInstanceOf(
      RawRecordTooLargeError,
    )
  })
})

describe('recording edits in the history (#195), against DynamoDB Local', () => {
  const AT = new Date('2026-12-30T10:00:00.000Z')
  const clocked = createDynamoRecordRepository({ ...table, now: () => AT })
  const history = createDynamoHistoryRepository(table)
  const EDITOR = randomUUID()

  async function rawItem(treeId: string, sk: string) {
    const { Item } = await table.client.send(
      new GetCommand({ TableName: table.tableName, Key: { PK: `TREE#${treeId}`, SK: sk } }),
    )
    return Item
  }

  it('writes one entry with the edit: who, when, each record and the tree version it made', async () => {
    const treeId = await newTree()
    const ada = person()
    const bea = person()
    const register = source()
    await records.write(treeId, [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'person', record: bea },
    ])

    const result = await clocked.write(
      treeId,
      [
        { action: 'create', type: 'source', record: register },
        { action: 'update', type: 'person', record: ada, version: 1 },
        { action: 'delete', type: 'person', id: bea.id, version: 1 },
      ],
      { by: EDITOR },
    )

    expect(result.entryId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/)
    expect(await history.get(treeId, result.entryId ?? '')).toEqual({
      entryId: result.entryId,
      at: AT.toISOString(),
      kind: 'edit',
      userId: EDITOR,
      treeVersion: result.treeVersion,
      // A deletion names the version deleted; the others, the version written.
      records: [
        { type: 'source', id: register.id, action: 'create', version: 1 },
        { type: 'person', id: ada.id, action: 'update', version: 2 },
        { type: 'person', id: bea.id, action: 'delete', version: 1 },
      ],
    })
  })

  it("keeps entries in the tree's own history partition, by entry ID", async () => {
    const treeId = await newTree()
    const { entryId } = await records.write(
      treeId,
      [{ action: 'create', type: 'person', record: person() }],
      { by: EDITOR },
    )
    const { Item } = await table.client.send(
      new GetCommand({
        TableName: table.tableName,
        Key: { PK: `HIST#${treeId}`, SK: `ENTRY#${entryId ?? ''}` },
      }),
    )
    expect(Item).toBeDefined()
    expect(await records.hasRecords(treeId)).toBe(true)
  })

  it('marks each record it creates or updates with the entry ID', async () => {
    const treeId = await newTree()
    const ada = person()
    const created = await records.write(
      treeId,
      [{ action: 'create', type: 'person', record: ada }],
      { by: EDITOR },
    )
    expect((await rawItem(treeId, `PERSON#${ada.id}`))?.changeId).toBe(created.entryId)

    const updated = await records.write(
      treeId,
      [{ action: 'update', type: 'person', record: ada, version: 1 }],
      { by: EDITOR },
    )
    expect(updated.entryId).not.toBe(created.entryId)
    expect((await rawItem(treeId, `PERSON#${ada.id}`))?.changeId).toBe(updated.entryId)
    expect(await records.get(treeId, 'person', ada.id)).toEqual({ ...ada, version: 2 })
  })

  it('without `by`, writes no entry and takes the entry ID off records it updates', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }], {
      by: EDITOR,
    })
    const result = await records.write(treeId, [
      { action: 'update', type: 'person', record: ada, version: 1 },
    ])

    expect(result.entryId).toBeUndefined()
    expect((await rawItem(treeId, `PERSON#${ada.id}`))?.changeId).toBeUndefined()
    expect((await history.list(treeId, { limit: 50 })).entries).toHaveLength(1)
  })

  it('writes no entry when the write fails', async () => {
    const treeId = await newTree()
    const ada = person()
    await records.write(treeId, [{ action: 'create', type: 'person', record: ada }])
    await expect(
      records.write(treeId, [{ action: 'update', type: 'person', record: ada, version: 7 }], {
        by: EDITOR,
      }),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(await history.list(treeId, { limit: 50 })).toEqual({ entries: [] })
  })

  it('takes 98 records with an entry, the entry and tree version making 100 items', async () => {
    const treeId = await newTree()
    const writes = Array.from({ length: 98 }, () => ({
      action: 'create' as const,
      type: 'person' as const,
      record: person(),
    }))
    const { entryId } = await records.write(treeId, writes, { by: EDITOR })
    const entry = await history.get(treeId, entryId ?? '')
    expect(entry?.kind === 'edit' ? entry.records : []).toHaveLength(98)
  })

  it('refuses 99 records with an entry, writing nothing', async () => {
    const treeId = await newTree()
    const writes = Array.from({ length: 99 }, () => ({
      action: 'create' as const,
      type: 'person' as const,
      record: person(),
    }))
    await expect(records.write(treeId, writes, { by: EDITOR })).rejects.toBeInstanceOf(
      ChangeTooLargeError,
    )
    expect(await records.list(treeId, 'person')).toEqual([])
    expect(await history.list(treeId, { limit: 50 })).toEqual({ entries: [] })
  })
})
