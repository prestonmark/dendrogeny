import { randomUUID } from 'node:crypto'
import { GetCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it } from 'vitest'
import { createDynamoImportRepository, JOB_KEPT_DAYS } from '../imports/dynamodb.ts'
import type { StoredImportJob } from '../imports/repository.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { TreeBusyError } from '../records/repository.ts'
import { createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { createDynamoClearRepository } from './dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const clears = createDynamoClearRepository(table)
const imports = createDynamoImportRepository(table)

const at = (iso: string) => new Date(iso)
const START = '2026-12-26T10:00:00.000Z'
const deleted = { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 }

async function item(treeId: string, sk: string) {
  const result = await table.client.send(
    new GetCommand({ TableName: table.tableName, Key: { PK: `TREE#${treeId}`, SK: sk } }),
  )
  return result.Item
}

const meta = (treeId: string) => item(treeId, 'META')

async function started(treeId: string, startedAt = START) {
  const job = { treeId, id: randomUUID(), createdBy: randomUUID(), startedAt: at(startedAt) }
  expect(await clears.start(job)).toBe('started')
  return job
}

/** Starts an import run on the tree, so its mark holds the tree. */
async function importRunning(treeId: string, startedAt: string) {
  const job: StoredImportJob = {
    treeId,
    id: randomUUID(),
    state: 'waiting',
    createdBy: randomUUID(),
    size: 100,
    createdAt: startedAt,
    uploadExpiresAt: '2026-12-26T11:00:00.000Z',
  }
  await imports.create(job)
  expect(await imports.start(treeId, job.id, at(startedAt))).toBe('started')
  return job
}

describe('clear jobs, against DynamoDB Local', () => {
  it('starts a clear as running, marking the tree as busy with it until the timeout', async () => {
    const { tree } = await seedWorld(table)
    const job = await started(tree.treeId)

    expect(await clears.get(tree.treeId, job.id)).toEqual({
      treeId: tree.treeId,
      id: job.id,
      state: 'running',
      createdBy: job.createdBy,
      startedAt: START,
    })
    expect(await meta(tree.treeId)).toMatchObject({
      runningJob: job.id,
      runningJobKind: 'clear',
      runningUntil: Date.parse('2026-12-26T10:05:00.000Z'),
      version: 0,
    })
  })

  it('stores the job under CLEAR#, kept for 30 days, without the tree name', async () => {
    const { tree } = await seedWorld(table)
    const job = await started(tree.treeId)
    const stored = await item(tree.treeId, `CLEAR#${job.id}`)
    expect(stored?.ttl).toBe(Date.parse(START) / 1000 + JOB_KEPT_DAYS * 24 * 60 * 60)
    expect(JSON.stringify(stored)).not.toContain(tree.name)
  })

  it("won't start while an import's mark holds the tree, and says so", async () => {
    const { tree } = await seedWorld(table)
    await importRunning(tree.treeId, START)
    const job = { treeId: tree.treeId, id: randomUUID(), createdBy: randomUUID() }

    expect(await clears.start({ ...job, startedAt: at('2026-12-26T10:01:00.000Z') })).toBe(
      'import_running',
    )
    expect(await clears.get(tree.treeId, job.id)).toBeUndefined()
    // Once the import's mark lapses, a clear may start.
    expect(await clears.start({ ...job, startedAt: at('2026-12-26T10:05:00.000Z') })).toBe(
      'started',
    )
  })

  it("won't start while another clear runs, and an import won't start either", async () => {
    const { tree } = await seedWorld(table)
    await started(tree.treeId)
    const second = { treeId: tree.treeId, id: randomUUID(), createdBy: randomUUID() }

    expect(await clears.start({ ...second, startedAt: at('2026-12-26T10:01:00.000Z') })).toBe(
      'clear_running',
    )
    const waiting: StoredImportJob = {
      treeId: tree.treeId,
      id: randomUUID(),
      state: 'waiting',
      createdBy: randomUUID(),
      size: 100,
      createdAt: START,
      uploadExpiresAt: '2026-12-26T10:15:00.000Z',
    }
    await imports.create(waiting)
    expect(await imports.start(tree.treeId, waiting.id, at('2026-12-26T10:01:00.000Z'))).toBe(
      'tree_busy',
    )
  })

  it("won't start on a tree that doesn't exist", async () => {
    const job = { treeId: randomUUID(), id: randomUUID(), createdBy: randomUUID() }
    expect(await clears.start({ ...job, startedAt: at(START) })).toBe('no_tree')
    expect(await clears.get(job.treeId, job.id)).toBeUndefined()
  })

  it('refuses edits while it runs, naming the clear', async () => {
    const { tree } = await seedWorld(table)
    await started(tree.treeId, new Date().toISOString())
    const records = createDynamoRecordRepository(table)

    const edit = records.write(tree.treeId, [
      { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Register' } },
    ])
    await expect(edit).rejects.toBeInstanceOf(TreeBusyError)
    await expect(edit).rejects.toMatchObject({ job: 'clear' })
    expect(await records.runningJob(tree.treeId)).toBe('clear')
  })

  it('finishes with the counts, clearing the mark and increasing the tree version', async () => {
    const { tree } = await seedWorld(table)
    const job = await started(tree.treeId)
    await clears.finish(tree.treeId, job.id, deleted, at('2026-12-26T10:00:20.000Z'))

    expect(await clears.get(tree.treeId, job.id)).toEqual({
      treeId: tree.treeId,
      id: job.id,
      state: 'done',
      createdBy: job.createdBy,
      startedAt: START,
      finishedAt: '2026-12-26T10:00:20.000Z',
      deleted,
    })
    const after = await meta(tree.treeId)
    expect(after?.version).toBe(1)
    for (const name of ['runningJob', 'runningJobKind', 'runningUntil']) {
      expect(after).not.toHaveProperty(name)
    }
    // A finished job can't finish again.
    await expect(
      clears.finish(tree.treeId, job.id, deleted, at('2026-12-26T10:00:30.000Z')),
    ).rejects.toThrow()
  })

  it('fails with a code, clearing the mark and increasing the tree version', async () => {
    const { tree } = await seedWorld(table)
    const job = await started(tree.treeId)
    await clears.fail(tree.treeId, job.id, 'internal_error', at('2026-12-26T10:00:20.000Z'))

    expect(await clears.get(tree.treeId, job.id)).toMatchObject({
      state: 'failed',
      startedAt: START,
      finishedAt: '2026-12-26T10:00:20.000Z',
      failure: 'internal_error',
    })
    const after = await meta(tree.treeId)
    expect(after?.version).toBe(1)
    expect(after).not.toHaveProperty('runningJob')
  })

  it("doesn't find another tree's job", async () => {
    const { tree, otherTree } = await seedWorld(table)
    const job = await started(tree.treeId)
    expect(await clears.get(otherTree.treeId, job.id)).toBeUndefined()
  })
})
