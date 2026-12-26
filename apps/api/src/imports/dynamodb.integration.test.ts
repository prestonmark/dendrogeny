import { randomUUID } from 'node:crypto'
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb'
import type { ImportJobReport } from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { createDynamoImportRepository, JOB_KEPT_DAYS } from './dynamodb.ts'
import type { StoredImportJob } from './repository.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const imports = createDynamoImportRepository(table)
const records = createDynamoRecordRepository(table)

const report: ImportJobReport = {
  counts: { people: 2, families: 1, sources: 0, citations: 0, notes: 0 },
  unusedSharedNotes: 0,
  restrictedRecords: 0,
  droppedChangeStamps: 3,
  keptRaw: [{ tag: '_UID', count: 2 }],
  warnings: [{ code: 'dropped-link', count: 1, lineNumbers: [12] }],
  problems: [],
}

function waitingJob(treeId: string, createdAt = '2026-12-26T10:00:00.000Z'): StoredImportJob {
  return {
    treeId,
    id: randomUUID(),
    state: 'waiting',
    createdBy: randomUUID(),
    size: 4096,
    createdAt,
    uploadExpiresAt: '2026-12-26T10:15:00.000Z',
  }
}

describe('import jobs, against DynamoDB Local', () => {
  it('stores a job and reads it back, in each state', async () => {
    const { tree } = await seedWorld(table)
    const base = waitingJob(tree.treeId)
    const rest = {
      treeId: base.treeId,
      createdBy: base.createdBy,
      size: base.size,
      createdAt: base.createdAt,
    }
    const jobs: StoredImportJob[] = [
      base,
      { ...rest, id: randomUUID(), state: 'running', startedAt: '2026-12-26T10:01:00.000Z' },
      {
        ...rest,
        id: randomUUID(),
        state: 'done',
        startedAt: '2026-12-26T10:01:00.000Z',
        finishedAt: '2026-12-26T10:02:00.000Z',
        report,
      },
      {
        ...rest,
        id: randomUUID(),
        state: 'failed',
        finishedAt: '2026-12-26T10:02:00.000Z',
        failure: 'unsupported_encoding',
      },
    ]
    for (const job of jobs) await imports.create(job)
    for (const job of jobs) expect(await imports.get(tree.treeId, job.id)).toEqual(job)
  })

  it("finds nothing for an unknown ID, or another tree's job", async () => {
    const { tree, otherTree } = await seedWorld(table)
    const theirs = waitingJob(otherTree.treeId)
    await imports.create(theirs)

    expect(await imports.get(tree.treeId, randomUUID())).toBeUndefined()
    expect(await imports.get(tree.treeId, theirs.id)).toBeUndefined()
  })

  it("lists a tree's jobs, and nothing else in the tree", async () => {
    const { tree, otherTree } = await seedWorld(table)
    const first = waitingJob(tree.treeId, '2026-12-26T09:00:00.000Z')
    const second = waitingJob(tree.treeId, '2026-12-26T10:00:00.000Z')
    await imports.create(second)
    await imports.create(first)
    await imports.create(waitingJob(otherTree.treeId))
    await records.write(tree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])

    const listed = await imports.list(tree.treeId)
    expect(listed.map((job) => job.id).sort()).toEqual([first.id, second.id].sort())
    expect(await imports.list(randomUUID())).toEqual([])
  })

  it('refuses to create a job whose ID is taken, and keeps the first', async () => {
    const { tree } = await seedWorld(table)
    const job = waitingJob(tree.treeId)
    await imports.create(job)

    await expect(imports.create({ ...job, size: 1 })).rejects.toThrow()
    expect((await imports.get(tree.treeId, job.id))?.size).toBe(4096)
  })

  it('lets DynamoDB delete a job some days after it was created', async () => {
    const { tree } = await seedWorld(table)
    const job = waitingJob(tree.treeId)
    await imports.create(job)

    const { Item } = await table.client.send(
      new GetCommand({
        TableName: table.tableName,
        Key: { PK: `TREE#${tree.treeId}`, SK: `IMPORT#${job.id}` },
      }),
    )
    expect(JOB_KEPT_DAYS).toBe(30)
    expect(Item?.ttl).toBe(Date.parse(job.createdAt) / 1000 + JOB_KEPT_DAYS * 24 * 60 * 60)
  })

  it('refuses a stored job that fails its schema, without quoting it', async () => {
    const { tree } = await seedWorld(table)
    const id = randomUUID()
    await table.client.send(
      new PutCommand({
        TableName: table.tableName,
        Item: { PK: `TREE#${tree.treeId}`, SK: `IMPORT#${id}`, state: 'sideways', note: 'Ada' },
      }),
    )
    const failure = await imports.get(tree.treeId, id).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).not.toContain('Ada')
  })
})

describe('whether a tree has records, against DynamoDB Local', () => {
  it('is false for a new tree, whose members and META are not records', async () => {
    const { tree } = await seedWorld(table)
    expect(await records.hasRecords(tree.treeId)).toBe(false)
  })

  it.each(['person', 'family', 'source'] as const)('is true with only a %s', async (type) => {
    const { tree } = await seedWorld(table)
    const id = randomUUID()
    await records.putMany(tree.treeId, [
      type === 'person'
        ? { type, record: { id, sex: 'unknown', names: [] } }
        : type === 'family'
          ? { type, record: { id, partners: [], children: [] } }
          : { type, record: { id, title: 'Register' } },
    ])
    expect(await records.hasRecords(tree.treeId)).toBe(true)
  })

  it("is false with only import jobs, or another tree's records", async () => {
    const { tree, otherTree } = await seedWorld(table)
    await imports.create(waitingJob(tree.treeId))
    await records.write(otherTree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])
    expect(await records.hasRecords(tree.treeId)).toBe(false)
  })
})

describe('moving a job on, against DynamoDB Local', () => {
  const at = (iso: string) => new Date(iso)
  const meta = async (treeId: string) =>
    (
      await table.client.send(
        new GetCommand({ TableName: table.tableName, Key: { PK: `TREE#${treeId}`, SK: 'META' } }),
      )
    ).Item

  it('starts a waiting job once, marking the tree as importing until the timeout', async () => {
    const { tree } = await seedWorld(table)
    const job = waitingJob(tree.treeId)
    await imports.create(job)

    expect(await imports.start(tree.treeId, job.id, at('2026-12-26T10:01:00.000Z'))).toBe('started')
    expect(await imports.get(tree.treeId, job.id)).toMatchObject({
      state: 'running',
      startedAt: '2026-12-26T10:01:00.000Z',
    })
    expect(await meta(tree.treeId)).toMatchObject({
      runningJob: job.id,
      runningJobKind: 'import',
      runningUntil: Date.parse('2026-12-26T10:06:00.000Z'),
      version: 0,
    })
    expect(await imports.start(tree.treeId, job.id, at('2026-12-26T10:01:01.000Z'))).toBe(
      'not_waiting',
    )
    expect(await imports.start(tree.treeId, randomUUID(), at('2026-12-26T10:01:01.000Z'))).toBe(
      'not_waiting',
    )
  })

  it("won't start a job while another runs, until that one's time is up", async () => {
    const { tree } = await seedWorld(table)
    const first = waitingJob(tree.treeId)
    const second = waitingJob(tree.treeId)
    await imports.create(first)
    await imports.create(second)
    await imports.start(tree.treeId, first.id, at('2026-12-26T10:01:00.000Z'))

    expect(await imports.start(tree.treeId, second.id, at('2026-12-26T10:02:00.000Z'))).toBe(
      'tree_busy',
    )
    expect((await imports.get(tree.treeId, second.id))?.state).toBe('waiting')
    expect(await imports.start(tree.treeId, second.id, at('2026-12-26T10:06:00.000Z'))).toBe(
      'started',
    )
  })

  it('finishes a run with its report, clearing the mark and increasing the tree version', async () => {
    const { tree } = await seedWorld(table)
    const job = waitingJob(tree.treeId)
    await imports.create(job)
    await imports.start(tree.treeId, job.id, at('2026-12-26T10:01:00.000Z'))
    await imports.finish(tree.treeId, job.id, report, at('2026-12-26T10:02:00.000Z'))

    expect(await imports.get(tree.treeId, job.id)).toEqual({
      treeId: tree.treeId,
      id: job.id,
      state: 'done',
      createdBy: job.createdBy,
      size: job.size,
      createdAt: job.createdAt,
      startedAt: '2026-12-26T10:01:00.000Z',
      finishedAt: '2026-12-26T10:02:00.000Z',
      report,
    })
    const item = await meta(tree.treeId)
    expect(item?.version).toBe(1)
    for (const name of ['runningJob', 'runningJobKind', 'runningUntil']) {
      expect(item).not.toHaveProperty(name)
    }
    await expect(
      imports.finish(tree.treeId, job.id, report, at('2026-12-26T10:03:00.000Z')),
    ).rejects.toThrow()
  })

  it('fails a run with a code, clearing the mark and increasing the tree version', async () => {
    const { tree } = await seedWorld(table)
    const job = waitingJob(tree.treeId)
    await imports.create(job)
    await imports.start(tree.treeId, job.id, at('2026-12-26T10:01:00.000Z'))
    await imports.fail(tree.treeId, job.id, 'unreadable_file', at('2026-12-26T10:02:00.000Z'))

    expect(await imports.get(tree.treeId, job.id)).toMatchObject({
      state: 'failed',
      startedAt: '2026-12-26T10:01:00.000Z',
      finishedAt: '2026-12-26T10:02:00.000Z',
      failure: 'unreadable_file',
    })
    const item = await meta(tree.treeId)
    expect(item?.version).toBe(1)
    expect(item).not.toHaveProperty('runningJob')
  })

  it("fails a job that never started without touching another run's mark", async () => {
    const { tree } = await seedWorld(table)
    const running = waitingJob(tree.treeId)
    const refused = waitingJob(tree.treeId)
    await imports.create(running)
    await imports.create(refused)
    await imports.start(tree.treeId, running.id, at('2026-12-26T10:01:00.000Z'))
    await imports.fail(tree.treeId, refused.id, 'tree_not_empty', at('2026-12-26T10:02:00.000Z'))

    expect(await imports.get(tree.treeId, refused.id)).toMatchObject({
      state: 'failed',
      failure: 'tree_not_empty',
    })
    expect(await imports.get(tree.treeId, refused.id)).not.toHaveProperty('startedAt')
    expect(await meta(tree.treeId)).toMatchObject({ runningJob: running.id, version: 0 })
  })
})
