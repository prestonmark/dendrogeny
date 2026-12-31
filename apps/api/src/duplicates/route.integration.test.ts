import { randomUUID } from 'node:crypto'
import { UpdateCommand } from '@aws-sdk/lib-dynamodb'
import {
  MAX_DUPLICATES,
  apiErrorSchema,
  distinctPeopleSchema,
  duplicatesResponseSchema,
  parseDate,
  type Family,
  type Person,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'

// Possible duplicates in a tree, and marking two people as not the same (ADR 0014, #201).
// Made-up people only.

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)

type Content<T> = Omit<T, 'version'>

const person = (given: string, born?: string, surname = 'Newcombe'): Content<Person> => ({
  id: randomUUID(),
  sex: 'female',
  names: [{ given, surname }],
  ...(born !== undefined && { events: [{ type: 'birth', date: parseDate(born).date }] }),
})

const put = (treeId: string, people: Content<Person>[], families: Content<Family>[] = []) =>
  records.putMany(treeId, [
    ...people.map((record) => ({ type: 'person' as const, record })),
    ...families.map((record) => ({ type: 'family' as const, record })),
  ])

/** A tree with Ada entered twice, a third Ada less like them, and someone else. */
async function adas() {
  const world = await seedWorld(table)
  const [ada, again] = [person('Ada', '3 MAY 1850'), person('Ada', '3 MAY 1850')]
  const [maybe, bea] = [person('Ada', '1851'), person('Bea', '1850')]
  await put(world.tree.treeId, [ada, again, maybe, bea])
  const pair = (first: Content<Person>, second: Content<Person>) =>
    [first.id, second.id].sort() as [string, string]
  return { world, ada, again, maybe, bea, pair }
}

const get = (world: TestWorld, caller: Caller = 'editor') =>
  callAs(app, world, caller, `/api/trees/${world.tree.treeId}/duplicates`)

async function duplicates(world: TestWorld) {
  const response = await get(world)
  expect(response.status).toBe(200)
  return duplicatesResponseSchema.parse(await response.json())
}

const pairsOf = async (world: TestWorld) =>
  (await duplicates(world)).pairs.map(({ a, b }) => [a, b])

function mark(world: TestWorld, body: unknown, caller: Caller = 'editor') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/distinct-people`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

describe('GET /trees/:treeId/duplicates', () => {
  it('gives the pairs that may be one person, best first, with reasons', async () => {
    const { world, ada, again, maybe, pair } = await adas()
    const found = await duplicates(world)
    expect(found.treeVersion).toBe(0)
    expect(found.total).toBe(3)
    const [best, ...others] = found.pairs
    expect([best?.a, best?.b]).toEqual(pair(ada, again))
    expect(best).toMatchObject({ band: 'likely', reasons: ['same_name', 'same_birth_date'] })
    expect(others.map(({ a, b }) => [a, b])).toEqual(
      expect.arrayContaining([pair(ada, maybe), pair(again, maybe)]),
    )
    expect(others.every(({ band }) => band === 'possible')).toBe(true)
  })

  it('gives none for an empty tree, and never people of another tree', async () => {
    const world = await seedWorld(table)
    expect(await duplicates(world)).toEqual({ treeVersion: 0, pairs: [], total: 0 })
    await put(world.tree.treeId, [person('Ada', '3 MAY 1850')])
    await put(world.otherTree.treeId, [person('Ada', '3 MAY 1850')])
    expect(await pairsOf(world)).toEqual([])
  })

  it('gives the best of a great many, with how many there are', async () => {
    const world = await seedWorld(table)
    // Each pairs with every other.
    const people = Array.from({ length: 40 }, () => person('Ada', '3 MAY 1850'))
    await put(world.tree.treeId, people)
    const found = await duplicates(world)
    expect(found.pairs).toHaveLength(MAX_DUPLICATES)
    expect(found.total).toBe((40 * 39) / 2)
  })

  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const { world } = await adas()
    expect((await get(world, caller)).status).toBe(status)
  })

  it('checks 10,000 people well within the API function’s 10 seconds', async () => {
    const world = await seedWorld(table)
    const starts = 'Ash Brack Clove Dun Elder Fern Gorse Haw Ivy Larch'.split(' ')
    const ends = 'worth ley combe stead wick mere thorpe den gate shaw'.split(' ')
    const people = Array.from({ length: 10_000 }, (_, n) =>
      person(
        `Given${String.fromCharCode(97 + (n % 26), 97 + (Math.floor(n / 26) % 26))}`,
        n % 5 === 0 ? undefined : String(1700 + (n % 200)),
        `${starts[n % 10] ?? ''}${ends[Math.floor(n / 10) % 10] ?? ''}`,
      ),
    )
    const families = Array.from({ length: 5_000 }, (_, n): Content<Family> => ({
      id: randomUUID(),
      partners: [people[n * 2]?.id ?? '', people[n * 2 + 1]?.id ?? ''],
      children: [],
    }))
    await put(world.tree.treeId, people, families)

    const started = Date.now()
    await duplicates(world)
    expect(Date.now() - started).toBeLessThan(10_000)
  }, 120_000)
})

describe('POST /trees/:treeId/distinct-people', () => {
  it('stops the pair being suggested again, whichever is named first', async () => {
    const { world, ada, again, maybe, pair } = await adas()
    const [first, second] = pair(ada, again)
    const response = await mark(world, { people: [second, first] })
    expect(response.status).toBe(200)
    expect(distinctPeopleSchema.parse(await response.json())).toEqual({ people: [first, second] })

    const left = await duplicates(world)
    expect(left.total).toBe(2)
    expect(left.pairs.map(({ a, b }) => [a, b])).toEqual(
      expect.arrayContaining([pair(ada, maybe), pair(again, maybe)]),
    )
    // Marking them again changes nothing.
    expect((await mark(world, { people: [first, second] })).status).toBe(200)
    expect((await duplicates(world)).total).toBe(2)
  })

  it("leaves the tree's version alone, so nobody downloads it again", async () => {
    const { world, ada, again } = await adas()
    await mark(world, { people: [ada.id, again.id] })
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
  })

  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const { world, ada, again } = await adas()
    expect((await mark(world, { people: [ada.id, again.id] }, caller)).status).toBe(status)
    expect((await duplicates(world)).total).toBe(status === 200 ? 2 : 3)
  })

  it('refuses someone who isn’t in the tree, though they are in another', async () => {
    const { world, ada } = await adas()
    const theirs = person('Ada', '3 MAY 1850')
    await put(world.otherTree.treeId, [theirs])
    for (const id of [theirs.id, randomUUID()]) {
      expect(await errorOf(await mark(world, { people: [ada.id, id] }), 400)).toEqual({
        error: 'invalid_reference',
        issues: [{ path: ['people'], code: 'invalid_reference' }],
      })
    }
  })

  it('refuses anything but two different people, by path and never by value', async () => {
    const { world, ada } = await adas()
    for (const body of [
      { people: [ada.id, ada.id] },
      { people: [ada.id] },
      { people: [ada.id, 'Newcombe'] },
      {},
      '{',
    ]) {
      const error = await errorOf(await mark(world, body), 400)
      expect(error.error).toBe('invalid_request')
      expect(JSON.stringify(error)).not.toContain('Newcombe')
    }
    expect(await errorOf(await mark(world, { people: ['x'.repeat(2_000)] }), 413)).toEqual({
      error: 'request_too_large',
    })
  })

  it('refuses while a job holds the tree', async () => {
    const { world, ada, again } = await adas()
    await table.client.send(
      new UpdateCommand({
        TableName: table.tableName,
        Key: { PK: `TREE#${world.tree.treeId}`, SK: 'META' },
        UpdateExpression: 'SET runningJob = :id, runningJobKind = :kind, runningUntil = :until',
        ExpressionAttributeValues: {
          ':id': randomUUID(),
          ':kind': 'clear',
          ':until': Date.now() + 60_000,
        },
      }),
    )
    const response = await mark(world, { people: [ada.id, again.id] })
    expect(await errorOf(response, 409)).toEqual({ error: 'clear_in_progress' })
  })
})
