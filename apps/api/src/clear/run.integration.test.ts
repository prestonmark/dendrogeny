import { randomUUID } from 'node:crypto'
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoDistinctRepository } from '../duplicates/dynamodb.ts'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createDynamoImportRepository } from '../imports/dynamodb.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { RecordRepository } from '../records/repository.ts'
import { createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createDynamoClearRepository } from './dynamodb.ts'
import { runClear } from './run.ts'
import { CLEAR_STOP_SECONDS, CLEAR_TIMEOUT_SECONDS } from './state.ts'

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)
const clears = createDynamoClearRepository(table)
/** As the clear function's role reaches the table (#230). */
const asFunction = {
  records: createDynamoRecordRepository(table.asRole('clear')),
  clears: createDynamoClearRepository(table.asRole('clear')),
}
const history = createDynamoHistoryRepository(table)
const distinct = createDynamoDistinctRepository(table)

const FILLED = { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 }
const EMPTY = { people: 0, families: 0, sources: 0, rawRecords: 0, imports: 0 }

/** A world whose tree holds the sample family, records kept raw and a finished import job. */
async function filledWorld() {
  const world = await seedWorld(table)
  await importSampleFamily(table, world.tree.treeId)
  await records.putRawRecords(world.tree.treeId, [
    { tag: 'REPO', xref: '@R1@', children: [] },
    { tag: 'SUBM', xref: '@U1@', children: [] },
  ])
  await imports.create({
    treeId: world.tree.treeId,
    id: randomUUID(),
    state: 'failed',
    createdBy: world.users.owner,
    size: 100,
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    failure: 'unreadable_file',
  })
  // The other tree has records of its own, which must survive.
  await records.write(world.otherTree.treeId, [
    { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
  ])
  return world
}

async function contents(treeId: string) {
  const [people, families, sources, raw, jobs] = await Promise.all([
    records.list(treeId, 'person'),
    records.list(treeId, 'family'),
    records.list(treeId, 'source'),
    records.listRawRecords(treeId),
    imports.list(treeId),
  ])
  return {
    people: people.length,
    families: families.length,
    sources: sources.length,
    rawRecords: raw.length,
    imports: jobs.length,
  }
}

/** Starts a clear job as the route does, and returns what the function is sent. */
async function startClear(world: TestWorld, startedAt = new Date()) {
  const clearId = randomUUID()
  const outcome = await clears.start({
    treeId: world.tree.treeId,
    id: clearId,
    createdBy: world.users.owner,
    startedAt,
  })
  expect(outcome).toBe('started')
  return { treeId: world.tree.treeId, clearId }
}

function run(
  request: { treeId: string; clearId: string },
  repository: RecordRepository = asFunction.records,
  now?: () => Date,
) {
  return runClear({ records: repository, clears: asFunction.clears, ...(now && { now }) }, request)
}

describe('clearing a tree in the background', () => {
  it('deletes every person, family, source, record kept raw and import job', async () => {
    const world = await filledWorld()
    const request = await startClear(world)

    expect(await run(request)).toBe('done')
    expect(await contents(world.tree.treeId)).toEqual(EMPTY)
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
  })

  it('deletes who was marked as not the same person, but not in the other tree (#201)', async () => {
    const world = await filledWorld()
    const pair = [randomUUID(), randomUUID()] as const
    await distinct.putMany(world.tree.treeId, [pair])
    await distinct.putMany(world.otherTree.treeId, [pair])

    expect(await run(await startClear(world))).toBe('done')
    expect(await distinct.list(world.tree.treeId)).toEqual([])
    expect(await distinct.list(world.otherTree.treeId)).toHaveLength(1)
  })

  it('finishes the job with the counts, frees the tree and increases its version once', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    await run(request)

    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'done',
      deleted: FILLED,
    })
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    const edit = await records.write(world.tree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])
    expect(edit.treeVersion).toBe(2)
  })

  it('keeps the tree, its members, its own job and the other tree', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    await run(request)

    const meta = await table.client.send(
      new GetCommand({
        TableName: table.tableName,
        Key: { PK: `TREE#${world.tree.treeId}`, SK: 'META' },
      }),
    )
    expect(meta.Item?.name).toBe('Test tree')
    const members = createDynamoMembershipRepository(table)
    expect(await members.getMembership(world.tree.treeId, world.users.viewer)).toMatchObject({
      role: 'viewer',
    })
    expect(await clears.get(world.tree.treeId, request.clearId)).toBeDefined()
    expect(await records.list(world.otherTree.treeId, 'source')).toHaveLength(1)
  })

  it("keeps the tree's history (#195)", async () => {
    const world = await filledWorld()
    const { entryId } = await records.write(
      world.tree.treeId,
      [{ action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } }],
      { by: world.users.editor },
    )
    await run(await startClear(world))
    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries.map((entry) => entry.kind)).toEqual(['clear', 'edit'])
    expect(entries[1]?.entryId).toBe(entryId)
  })

  it('records the clear in the history, with its counts, by whoever started it (#209)', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    await run(request)

    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries).toEqual([
      {
        entryId: expect.any(String) as string,
        at: expect.any(String) as string,
        kind: 'clear',
        userId: world.users.owner,
        clearId: request.clearId,
        outcome: 'done',
        counts: { people: 40, families: 15, sources: 3 },
      },
    ])
  })

  it('records nothing for a clear that is skipped (#209)', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    await run(request)
    expect(await run(request)).toBe('skipped')
    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries).toHaveLength(1)
  })

  it('clears an empty tree too, increasing its version', async () => {
    const world = await seedWorld(table)
    const request = await startClear(world)
    expect(await run(request)).toBe('done')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'done',
      deleted: EMPTY,
    })
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('clears 10,000 records', async () => {
    const world = await seedWorld(table)
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 10_000 }, (_, index) => ({
        type: 'source' as const,
        record: { id: randomUUID(), title: `Register ${String(index)}` },
      })),
    )
    const request = await startClear(world)
    expect(await run(request)).toBe('done')
    expect(await records.hasRecords(world.tree.treeId)).toBe(false)
  }, 120_000)

  it('logs IDs, counts and the time taken, never the tree name or record contents', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const world = await filledWorld()
    const request = await startClear(world)
    await run(request)

    const text = logged.join('\n')
    expect(text).toContain(world.tree.treeId)
    expect(text).toContain(request.clearId)
    expect(text).toContain('"people":40')
    expect(text).toContain('durationMs')
    expect(text).not.toContain('Test tree')
    expect(text).not.toContain('Register')
  })
})

describe('events Lambda delivers more than once, late, or for no job', () => {
  it('skips a job that has finished, deleting nothing added since', async () => {
    const world = await seedWorld(table)
    const request = await startClear(world)
    expect(await run(request)).toBe('done')
    await records.write(world.tree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])

    expect(await run(request)).toBe('skipped')
    expect(await records.list(world.tree.treeId, 'source')).toHaveLength(1)
  })

  it('skips a job that does not exist, or is in another tree', async () => {
    const world = await filledWorld()
    expect(await run({ treeId: world.tree.treeId, clearId: randomUUID() })).toBe('skipped')
    const request = await startClear(world)
    expect(await run({ treeId: world.otherTree.treeId, clearId: request.clearId })).toBe('skipped')
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })

  it('skips a job past its timeout, which is then seen as timed out', async () => {
    const world = await filledWorld()
    const longAgo = new Date(Date.now() - (CLEAR_TIMEOUT_SECONDS + 1) * 1000)
    const request = await startClear(world, longAgo)
    expect(await run(request)).toBe('skipped')
    expect(await contents(world.tree.treeId)).toEqual(FILLED)
  })
})

describe('a clear that fails', () => {
  it('fails with internal_error when deleting fails, freeing the tree for edits', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    const failing: RecordRepository = {
      ...records,
      deleteAll: () => Promise.reject(new Error('Throttled')),
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await run(request, failing)).toBe('failed')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'failed',
      failure: 'internal_error',
    })
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('records a clear that failed, with why (#209)', async () => {
    const world = await filledWorld()
    const request = await startClear(world)
    const failing: RecordRepository = {
      ...records,
      deleteAll: () => Promise.reject(new Error('Throttled')),
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await run(request, failing)

    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'clear',
        userId: world.users.owner,
        clearId: request.clearId,
        outcome: 'failed',
        failure: 'internal_error',
      }),
    ])
    expect(entries[0]).not.toHaveProperty('counts')
  })

  it('stops at its stop time, before the function times out, and fails with timed_out', async () => {
    const world = await filledWorld()
    const startedAt = new Date()
    const request = await startClear(world, startedAt)
    // The deleting finds the stop time has come; the job is still within its timeout.
    const late = new Date(startedAt.getTime() + CLEAR_STOP_SECONDS * 1000)
    const lateRecords = createDynamoRecordRepository({ ...table, now: () => late })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await run(request, lateRecords)).toBe('failed')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'failed',
      failure: 'timed_out',
    })
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('logs the failure and the error type only', async () => {
    const logged: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
    const world = await filledWorld()
    const request = await startClear(world)
    class SecretError extends Error {
      override name = 'SecretError'
    }
    const failing: RecordRepository = {
      ...records,
      deleteAll: () => Promise.reject(new SecretError('Test tree')),
    }
    await run(request, failing)

    const text = logged.join('\n')
    expect(text).toContain('"failure":"internal_error"')
    expect(text).toContain('SecretError')
    expect(text).not.toContain('Test tree')
  })
})

// Deleting a tree (#109) runs as a clear marked deletesTree, which then removes the tree too.

const memberships = createDynamoMembershipRepository(table)

/** Starts a deletion as the route does, and returns what the function is sent. */
async function startDeletion(world: TestWorld, startedAt = new Date()) {
  const clearId = randomUUID()
  const outcome = await clears.start({
    treeId: world.tree.treeId,
    id: clearId,
    createdBy: world.users.owner,
    startedAt,
    deletesTree: true,
  })
  expect(outcome).toBe('started')
  return { treeId: world.tree.treeId, clearId }
}

/** The sort keys of every item left under a tree's partition key. */
async function itemsUnder(treeId: string): Promise<string[]> {
  const { Items = [] } = await table.client.send(
    new QueryCommand({
      TableName: table.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': `TREE#${treeId}` },
      ConsistentRead: true,
    }),
  )
  return Items.map((item) => String(item.SK))
}

describe('deleting a tree in the background', () => {
  it('removes its records, jobs, memberships and META, keeping only its own job', async () => {
    const world = await filledWorld()
    // An earlier clear's job, which goes too.
    const earlier = await startClear(world)
    await run(earlier)
    const request = await startDeletion(world)

    expect(await run(request)).toBe('done')
    expect(await itemsUnder(world.tree.treeId)).toEqual([`CLEAR#${request.clearId}`])
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'done',
      deleted: EMPTY,
      deletesTree: true,
    })
  })

  it("deletes its history and copies, more than one batch, and leaves the other tree's (#195, #196)", async () => {
    const world = await filledWorld()
    for (let count = 0; count < 30; count += 1) {
      const record = { id: randomUUID(), title: 'Register' }
      const { entryId = '' } = await records.write(
        world.tree.treeId,
        [{ action: 'create', type: 'source', record }],
        { by: world.users.editor },
      )
      await history.saveCopy(
        world.tree.treeId,
        entryId,
        { type: 'source', id: record.id },
        { after: { version: 1, data: JSON.stringify(record) } },
        String(count),
      )
    }
    await records.write(
      world.otherTree.treeId,
      [{ action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } }],
      { by: world.users.otherTreeMember },
    )

    expect(await run(await startDeletion(world))).toBe('done')
    const { Items = [] } = await table.client.send(
      new QueryCommand({
        TableName: table.tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `HIST#${world.tree.treeId}` },
        ConsistentRead: true,
      }),
    )
    expect(Items).toEqual([])
    expect((await history.list(world.otherTree.treeId, { limit: 50 })).entries).toHaveLength(1)
  })

  it('records a deletion that failed, as the tree and its history are still there (#209)', async () => {
    const world = await filledWorld()
    const request = await startDeletion(world)
    const failing: RecordRepository = {
      ...records,
      deleteAll: () => Promise.reject(new Error('Throttled')),
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await run(request, failing)).toBe('failed')

    const { entries } = await history.list(world.tree.treeId, { limit: 50 })
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'clear',
        clearId: request.clearId,
        outcome: 'failed',
        failure: 'internal_error',
        deletesTree: true,
      }),
    ])
  })

  it('reports what it deleted', async () => {
    const world = await filledWorld()
    const request = await startDeletion(world)
    await run(request)
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'done',
      deleted: FILLED,
    })
  })

  it("drops out of every member's list, and leaves the other tree", async () => {
    const world = await filledWorld()
    await run(await startDeletion(world))
    for (const user of [world.users.owner, world.users.editor, world.users.viewer]) {
      expect(await memberships.listTreesForUser(user)).toEqual([])
    }
    expect(await memberships.listTreesForUser(world.users.otherTreeMember)).toHaveLength(1)
    expect(await records.list(world.otherTree.treeId, 'source')).toHaveLength(1)
  })

  it('removes more members than one transaction can hold', async () => {
    const world = await seedWorld(table)
    const many = Array.from({ length: 120 }, () => randomUUID())
    for (const userId of many) {
      await memberships.addMembership({ treeId: world.tree.treeId, userId, role: 'viewer' })
    }
    const request = await startDeletion(world)
    expect(await run(request)).toBe('done')
    expect(await itemsUnder(world.tree.treeId)).toEqual([`CLEAR#${request.clearId}`])
  })

  it('logs IDs, counts and the time taken as tree_deleted, never the tree name', async () => {
    const logged: string[] = []
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
    const world = await filledWorld()
    const request = await startDeletion(world)
    await run(request)

    const text = logged.join('\n')
    expect(text).toContain('"event":"tree_deleted"')
    expect(text).toContain(request.clearId)
    expect(text).toContain('"people":40')
    expect(text).not.toContain('Test tree')
  })
})

describe('a deletion that fails', () => {
  it('keeps the tree and its members, frees it, and fails the job', async () => {
    const world = await filledWorld()
    const request = await startDeletion(world)
    const failing: RecordRepository = {
      ...records,
      deleteAll: () => Promise.reject(new Error('Throttled')),
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await run(request, failing)).toBe('failed')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'failed',
      failure: 'internal_error',
    })
    expect(await records.runningJob(world.tree.treeId)).toBeUndefined()
    expect(await memberships.listTreesForUser(world.users.viewer)).toHaveLength(1)
  })

  it('keeps the tree when removing it fails at the last step', async () => {
    const world = await filledWorld()
    const request = await startDeletion(world)
    const failingClears = {
      ...clears,
      finishDeletion: () => Promise.reject(new Error('TransactionCanceledException')),
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await runClear({ records, clears: failingClears }, request)).toBe('failed')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'failed',
    })
    expect(await memberships.getMembership(world.tree.treeId, world.users.owner)).toMatchObject({
      role: 'owner',
    })
    expect(await itemsUnder(world.tree.treeId)).toContain('META')
  })

  it('stops at its stop time and fails with timed_out, keeping the tree', async () => {
    const world = await filledWorld()
    const startedAt = new Date()
    const request = await startDeletion(world, startedAt)
    const late = new Date(startedAt.getTime() + CLEAR_STOP_SECONDS * 1000)
    const lateRecords = createDynamoRecordRepository({ ...table, now: () => late })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await run(request, lateRecords)).toBe('failed')
    expect(await clears.get(world.tree.treeId, request.clearId)).toMatchObject({
      state: 'failed',
      failure: 'timed_out',
    })
    expect(await itemsUnder(world.tree.treeId)).toContain('META')
  })
})
