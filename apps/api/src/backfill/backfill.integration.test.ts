import { randomUUID } from 'node:crypto'
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createTestTable } from '../testing/dynamodb.ts'
import { runBackfill, type BackfillDependencies } from './backfill.ts'

// Fills in what ADR 0012 adds for data from before it (#117): each member's email, from
// Cognito, and each tree in the index of all trees. Prints counts, never details.

const table = await createTestTable()
afterAll(() => table.drop())

const TREE = randomUUID()
const WITH_ACCOUNT = [randomUUID(), randomUUID()]
const WITHOUT_ACCOUNT = randomUUID()
const ALREADY = randomUUID()

const put = (Item: Record<string, unknown>) =>
  table.client.send(new PutCommand({ TableName: table.tableName, Item }))

const member = (userId: string, extra: Record<string, unknown> = {}) =>
  put({
    PK: `TREE#${TREE}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `TREE#${TREE}`,
    treeId: TREE,
    userId,
    role: 'viewer',
    ...extra,
  })

// Items as they were before ADR 0012: no emails, and META outside the index.
await put({ PK: `TREE#${TREE}`, SK: 'META', treeId: TREE, name: 'Old tree', version: 3 })
for (const userId of [...WITH_ACCOUNT, WITHOUT_ACCOUNT]) await member(userId)
await member(ALREADY, { email: 'kept@example.com' })
await put({ PK: `TREE#${TREE}`, SK: `PERSON#${randomUUID()}`, data: '{"names":[]}', version: 1 })

const accounts = createMemoryAccountDirectory({
  [WITH_ACCOUNT[0] ?? '']: 'first@example.com',
  [WITH_ACCOUNT[1] ?? '']: 'second@example.com',
  [ALREADY]: 'changed@example.com',
})

function dependencies(answer = '') {
  const output: string[] = []
  const deps: BackfillDependencies = {
    ...table,
    accounts,
    confirm: vi.fn(() => Promise.resolve(answer)),
    print: (line) => output.push(line),
  }
  return { deps, output }
}

const read = async (SK: string) =>
  (
    await table.client.send(
      new GetCommand({ TableName: table.tableName, Key: { PK: `TREE#${TREE}`, SK } }),
    )
  ).Item

describe('runBackfill', () => {
  it('touches nothing in prod unless "prod" is typed', async () => {
    const { deps } = dependencies('yes')
    await expect(runBackfill({ env: 'prod' }, deps)).rejects.toThrow(/nothing was changed/i)
    expect((await read(`MEMBER#${WITH_ACCOUNT[0] ?? ''}`))?.email).toBeUndefined()
    expect((await read('META'))?.GSI1PK).toBeUndefined()
  })

  it('fills in emails and the tree index, and prints only counts', async () => {
    const { deps, output } = dependencies()
    await runBackfill({ env: 'dev' }, deps)
    expect(deps.confirm).not.toHaveBeenCalled()

    expect((await read(`MEMBER#${WITH_ACCOUNT[0] ?? ''}`))?.email).toBe('first@example.com')
    expect((await read(`MEMBER#${WITH_ACCOUNT[1] ?? ''}`))?.email).toBe('second@example.com')
    expect((await read(`MEMBER#${WITHOUT_ACCOUNT}`))?.email).toBeUndefined()
    // An email already kept stays as it is.
    expect((await read(`MEMBER#${ALREADY}`))?.email).toBe('kept@example.com')
    expect(await read('META')).toMatchObject({ GSI1PK: 'TREES', GSI1SK: `TREE#${TREE}` })

    const printed = output.join('\n')
    expect(printed).toMatch(/2 emails added/)
    expect(printed).toMatch(/1 already had one/)
    expect(printed).toMatch(/1 with no account/)
    expect(printed).toMatch(/1 tree added to the index/)
    for (const detail of ['@', 'Old tree', TREE, ...WITH_ACCOUNT, WITHOUT_ACCOUNT, 'names']) {
      expect(printed).not.toContain(detail)
    }
  })

  it('changes nothing when run again', async () => {
    const { deps, output } = dependencies()
    await runBackfill({ env: 'dev' }, deps)
    const printed = output.join('\n')
    expect(printed).toMatch(/0 emails added/)
    expect(printed).toMatch(/0 trees added to the index/)
  })

  it('goes ahead in prod once "prod" is typed', async () => {
    const { deps } = dependencies('prod')
    await expect(runBackfill({ env: 'prod' }, deps)).resolves.toBeUndefined()
    expect(deps.confirm).toHaveBeenCalledOnce()
  })
})
