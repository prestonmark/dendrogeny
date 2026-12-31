import { randomBytes, randomUUID } from 'node:crypto'
import {
  changesResponseSchema,
  historyEntryDetailSchema,
  type HistoryEntryDetail,
} from '@dendrogeny/domain'
import { DeleteCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { openLocalStream } from '../local/stream.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoHistoryRepository } from './dynamodb.ts'
import { saveCopies } from './save.ts'

// The history function against DynamoDB Local's own stream (ADR 0014, #196): edits through the
// API, then the stream's records given to the function as Lambda would. Made-up people only.

const table = await createTestTable({ stream: true })
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const history = createDynamoHistoryRepository(table.asRole('history'))
const stream = await openLocalStream(table)

/** Gives the function everything written since it last ran, as one batch. */
async function runHistoryFunction() {
  return saveCopies(history, await stream.drain())
}

function person(given = 'Ada') {
  return { id: randomUUID(), sex: 'female' as const, names: [{ given, surname: 'Newcombe' }] }
}

async function post(world: TestWorld, changes: unknown[], caller: Caller = 'editor') {
  const response = await callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ changes }),
  })
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json()).entryId ?? ''
}

async function detail(world: TestWorld, entryId: string): Promise<HistoryEntryDetail> {
  const response = await callAs(
    app,
    world,
    'viewer',
    `/api/trees/${world.tree.treeId}/history/${entryId}`,
  )
  expect(response.status).toBe(200)
  return historyEntryDetailSchema.parse(await response.json())
}

/** The sort keys of the copies kept in a tree's history. */
async function copyKeys(treeId: string): Promise<string[]> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :copy)',
      ExpressionAttributeValues: { ':pk': `HIST#${treeId}`, ':copy': 'RECORD#' },
      ConsistentRead: true,
    }),
  )
  return Items.map((item) => String(item.SK))
}

describe('saving copies from the stream', () => {
  it('saves copies after a record is created, updated and deleted, each under its entry', async () => {
    const world = await seedWorld(table)
    const ada = person()
    const renamed = { ...ada, names: [{ given: 'Ada', surname: 'Brightwater' }] }
    const created = await post(world, [{ action: 'create', type: 'person', record: ada }])
    const updated = await post(world, [
      { action: 'update', type: 'person', record: renamed, version: 1 },
    ])
    const deleted = await post(world, [
      { action: 'delete', type: 'person', id: ada.id, version: 2 },
    ])

    await runHistoryFunction()

    expect((await detail(world, created)).copies).toEqual([
      { type: 'person', id: ada.id, after: { ...ada, version: 1 } },
    ])
    expect((await detail(world, updated)).copies).toEqual([
      {
        type: 'person',
        id: ada.id,
        before: { ...ada, version: 1 },
        after: { ...renamed, version: 2 },
      },
    ])
    expect((await detail(world, deleted)).copies).toEqual([
      { type: 'person', id: ada.id, before: { ...renamed, version: 2 } },
    ])
  })

  it('saves copies of the records the server changed too, deleted or updated', async () => {
    const world = await seedWorld(table)
    const ada = person('Ada')
    const bea = person('Bea')
    const couple = { id: randomUUID(), partners: [ada.id, bea.id], children: [] }
    const single = { id: randomUUID(), partners: [ada.id], children: [] }
    await post(world, [
      { action: 'create', type: 'person', record: ada },
      { action: 'create', type: 'person', record: bea },
      { action: 'create', type: 'family', record: couple },
      { action: 'create', type: 'family', record: single },
    ])
    const deleted = await post(world, [
      { action: 'delete', type: 'person', id: ada.id, version: 1 },
    ])

    await runHistoryFunction()

    const copies = (await detail(world, deleted)).copies
    expect(copies).toEqual(
      expect.arrayContaining([
        { type: 'person', id: ada.id, before: { ...ada, version: 1 } },
        {
          type: 'family',
          id: couple.id,
          before: { ...couple, version: 1 },
          after: { ...couple, partners: [bea.id], version: 2 },
        },
        { type: 'family', id: single.id, before: { ...single, version: 1 } },
      ]),
    )
    expect(copies).toHaveLength(3)
  })

  it('saves nothing for imports, clean-ups and writes without an entry', async () => {
    const world = await seedWorld(table)
    await runHistoryFunction()
    const sample = await importSampleFamily(table, world.tree.treeId)
    const ada = person()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: ada }])
    await records.deleteMany(world.tree.treeId, [{ type: 'person', id: ada.id }])

    const summary = await runHistoryFunction()

    expect(summary.counts.saved).toBe(0)
    expect(summary.counts.skipped).toBeGreaterThanOrEqual(sample.imported.people.length)
    expect(summary.counts.noEntry).toBe(1)
    expect(await copyKeys(world.tree.treeId)).toEqual([])
  })

  it('writes nothing new when the same batch comes again', async () => {
    const world = await seedWorld(table)
    await runHistoryFunction()
    await post(world, [
      { action: 'create', type: 'person', record: person('Ada') },
      { action: 'create', type: 'person', record: person('Bea') },
    ])
    const batch = await stream.drain()

    expect((await saveCopies(history, batch)).counts).toMatchObject({ saved: 2, already: 0 })
    expect((await saveCopies(history, batch)).counts).toMatchObject({ saved: 0, already: 2 })
    expect(await copyKeys(world.tree.treeId)).toHaveLength(2)
  })

  it('gives each deletion its own copy when a record is made again with its ID and deleted again', async () => {
    const world = await seedWorld(table)
    const ada = person('Ada')
    const ava = { ...ada, names: [{ given: 'Ava' }] }
    await post(world, [{ action: 'create', type: 'person', record: ada }])
    const first = await post(world, [{ action: 'delete', type: 'person', id: ada.id, version: 1 }])
    await post(world, [{ action: 'create', type: 'person', record: ava }])
    const second = await post(world, [{ action: 'delete', type: 'person', id: ada.id, version: 1 }])

    await runHistoryFunction()

    expect((await detail(world, first)).copies).toEqual([
      { type: 'person', id: ada.id, before: { ...ada, version: 1 } },
    ])
    expect((await detail(world, second)).copies).toEqual([
      { type: 'person', id: ada.id, before: { ...ava, version: 1 } },
    ])
  })

  it('saves nothing for an edit whose history has gone with its tree', async () => {
    const world = await seedWorld(table)
    await runHistoryFunction()
    const { entryId = '' } = await records.write(
      world.tree.treeId,
      [{ action: 'create', type: 'person', record: person() }],
      { by: world.users.editor },
    )
    await table.client.send(
      new DeleteCommand({
        TableName: table.tableName,
        Key: { PK: `HIST#${world.tree.treeId}`, SK: `ENTRY#${entryId}` },
      }),
    )

    expect((await runHistoryFunction()).counts).toMatchObject({ saved: 0, noEntry: 1 })
    expect(await copyKeys(world.tree.treeId)).toEqual([])
  })

  it('saves the copies of many records changed at once in a few transactions (#227)', async () => {
    const world = await seedWorld(table)
    await runHistoryFunction()
    const people = Array.from({ length: 50 }, (_, n) => person(`Ada ${String(n)}`))
    const entryId = await post(
      world,
      people.map((record) => ({ action: 'create', type: 'person', record })),
    )
    const send = vi.spyOn(table.client, 'send')
    const { counts } = await runHistoryFunction()
    const transactions = send.mock.calls.filter(([sent]) => sent instanceof TransactWriteCommand)
    send.mockRestore()
    expect(counts).toMatchObject({ saved: 50, failed: 0 })
    expect(transactions.length).toBeLessThanOrEqual(2)
    const { copies } = await detail(world, entryId)
    expect(new Set(copies.map(({ id }) => id))).toEqual(new Set(people.map(({ id }) => id)))
  })

  it('says what became of each copy saved together, saving those it can (#227)', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const [ada, bea, cleo, dot] = [person('Ada'), person('Bea'), person('Cleo'), person('Dot')]
    const entryId = await post(
      world,
      [ada, bea, cleo, dot].map((record) => ({ action: 'create', type: 'person', record })),
    )
    // Not from the stream: each is given here, after two were saved and one removed.
    await stream.drain()
    const copyOf = (record: ReturnType<typeof person>, sequence: string) => ({
      key: { type: 'person' as const, id: record.id },
      copies: { after: { version: 1, data: JSON.stringify(record) } },
      sequence,
    })
    const first = [copyOf(ada, '1'), copyOf(bea, '2')]
    expect(await history.saveTogether(treeId, entryId, first)).toEqual(['saved', 'saved'])
    const removed = await callAs(
      app,
      world,
      'owner',
      `/api/trees/${treeId}/people/${cleo.id}/history`,
      { method: 'DELETE' },
    )
    expect(removed.status).toBe(204)

    const all = [copyOf(ada, '1'), copyOf(bea, '9'), copyOf(cleo, '3'), copyOf(dot, '4')]
    expect(await history.saveTogether(treeId, entryId, all)).toEqual([
      'already',
      'taken',
      'removed',
      'saved',
    ])
    const { copies } = await detail(world, entryId)
    expect(copies.find(({ id }) => id === cleo.id)).toMatchObject({
      unavailable: 'removed',
    })
    expect(copies.find(({ id }) => id === dot.id)).toMatchObject({ after: { ...dot, version: 1 } })

    // An entry that has gone, as with its tree, takes none.
    expect(await history.saveTogether(treeId, randomUUID(), all.slice(0, 2))).toEqual([
      'no_entry',
      'no_entry',
    ])
  })

  it('keeps copies too large for one item in two, and reads them back', async () => {
    const world = await seedWorld(table)
    // Random text, which compression can't shrink below DynamoDB's item limit as a pair.
    const notes = () => Array.from({ length: 13 }, () => randomBytes(15_000).toString('base64'))
    const register = { id: randomUUID(), title: 'Register', notes: notes() }
    const rewritten = { ...register, notes: notes() }
    await post(world, [{ action: 'create', type: 'source', record: register }])
    const updated = await post(world, [
      { action: 'update', type: 'source', record: rewritten, version: 1 },
    ])

    await runHistoryFunction()

    expect((await detail(world, updated)).copies).toEqual([
      {
        type: 'source',
        id: register.id,
        before: { ...register, version: 1 },
        after: { ...rewritten, version: 2 },
      },
    ])
    expect((await copyKeys(world.tree.treeId)).filter((key) => key.includes(updated))).toHaveLength(
      2,
    )
  })
})
