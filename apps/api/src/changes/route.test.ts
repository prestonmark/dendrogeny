import { randomUUID } from 'node:crypto'
import { apiErrorSchema, type Family, type Person } from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { createMemoryMembershipRepository } from '../members/memory.ts'
import {
  ChangeTooLargeError,
  ConflictError,
  RecordTooLargeError,
  TreeNotFoundError,
  type RecordRepository,
  type WriteResult,
} from '../records/repository.ts'
import { unusedDependencies } from '../testing/records.ts'

// What DynamoDB Local can't be made to do on demand: lose races, or fail in particular ways.
// The integration tests cover the rest.

const TREE = randomUUID()
const EDITOR = 'editor-1'
const PATH = `/api/trees/${TREE}/changes`
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'

function fakeRecords(people: Person[] = [], families: Family[] = []) {
  const ok: WriteResult = { treeVersion: 8, entryId: ENTRY, records: [] }
  const records = {
    getTreeVersion: vi.fn(() => Promise.resolve(7 as number | undefined)),
    list: vi.fn((_treeId: string, type: string) =>
      Promise.resolve(type === 'person' ? people : type === 'family' ? families : []),
    ),
    // Read for the main photo of someone updated or deleted (#240).
    get: vi.fn((_treeId: string, _type: string, id: string) =>
      Promise.resolve(people.find((person) => person.id === id)),
    ),
    write: vi.fn<RecordRepository['write']>(() => Promise.resolve(ok)),
    putMany: vi.fn(() => Promise.reject(new Error('Not used'))),
    deleteMany: vi.fn(() => Promise.reject(new Error('Not used'))),
  }
  return { records, repository: records as unknown as RecordRepository }
}

function appWith(repository: RecordRepository) {
  return createApp({
    memberships: createMemoryMembershipRepository({
      trees: [{ treeId: TREE, name: 'Tree' }],
      memberships: [{ treeId: TREE, userId: EDITOR, role: 'editor' }],
    }),
    records: repository,
    ...unusedDependencies(),
    getClaims: () => ({ sub: EDITOR, token_use: 'access' }),
  })
}

function post(app: ReturnType<typeof appWith>, body: unknown) {
  return app.request(PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const newPerson = () => ({
  action: 'create',
  type: 'person',
  record: { id: randomUUID(), sex: 'female', names: [] },
})

/** A stored person in a stored family, so deleting them cascades. */
function personInFamily() {
  const person: Person = { id: randomUUID(), sex: 'male', names: [], version: 1 }
  const family: Family = { id: randomUUID(), partners: [person.id], children: [], version: 3 }
  return { person, family, change: { action: 'delete', type: 'person', id: person.id, version: 1 } }
}

describe('POST /changes without a cascade', () => {
  it('writes the changes without pinning the tree version, so the repository retries races', async () => {
    const { records, repository } = fakeRecords()
    const response = await post(appWith(repository), { changes: [newPerson()] })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ treeVersion: 8, entryId: ENTRY, records: [] })
    expect(records.getTreeVersion).not.toHaveBeenCalled()
    expect(records.write.mock.calls[0]?.[2]).toEqual({ requireExisting: [], by: EDITOR })
  })
})

describe('POST /changes with a cascade', () => {
  it('pins the tree version it read the families at', async () => {
    const { person, family, change } = personInFamily()
    const { records, repository } = fakeRecords([person], [family])

    expect((await post(appWith(repository), { changes: [change] })).status).toBe(200)
    expect(records.write.mock.calls[0]?.[2]).toEqual({
      requireExisting: [],
      treeVersion: 7,
      by: EDITOR,
    })
  })

  it('works the cascade out again when the tree changed meanwhile', async () => {
    const { person, family, change } = personInFamily()
    const { records, repository } = fakeRecords([person], [family])
    records.write
      .mockRejectedValueOnce(new ConflictError([], true))
      .mockRejectedValueOnce(
        new ConflictError(
          [{ type: 'family', id: family.id, reason: 'changed', currentVersion: 4 }],
          true,
        ),
      )

    const response = await post(appWith(repository), { changes: [change] })
    expect(response.status).toBe(200)
    expect(records.write).toHaveBeenCalledTimes(3)
    expect(records.getTreeVersion).toHaveBeenCalledTimes(3)
    expect(records.list).toHaveBeenCalledTimes(3)
  })

  it('gives up after three tries with a conflict', async () => {
    const { person, family, change } = personInFamily()
    const { records, repository } = fakeRecords([person], [family])
    records.write.mockRejectedValue(new ConflictError([], true))

    const response = await post(appWith(repository), { changes: [change] })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'conflict', conflicts: [] })
    expect(records.write).toHaveBeenCalledTimes(3)
  })

  it("doesn't retry when a record the request names has changed", async () => {
    const { person, family, change } = personInFamily()
    const { records, repository } = fakeRecords([person], [family])
    const conflict = {
      type: 'person' as const,
      id: person.id,
      reason: 'changed' as const,
      currentVersion: 2,
    }
    records.write.mockRejectedValue(new ConflictError([conflict], true))

    const response = await post(appWith(repository), { changes: [change] })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'conflict', conflicts: [conflict] })
    expect(records.write).toHaveBeenCalledTimes(1)
  })

  it("gets 404 when the tree's details have gone", async () => {
    const { change } = personInFamily()
    const { records, repository } = fakeRecords()
    records.getTreeVersion.mockResolvedValue(undefined)
    expect((await post(appWith(repository), { changes: [change] })).status).toBe(404)
    expect(records.write).not.toHaveBeenCalled()
  })
})

describe('POST /changes: errors from storage', () => {
  it.each<[string, Error, number, object]>([
    [
      'a record too large to store',
      new RecordTooLargeError(
        { type: 'person', id: '00000000-0000-4000-8000-000000000001' },
        400_000,
      ),
      413,
      {
        error: 'record_too_large',
        record: { type: 'person', id: '00000000-0000-4000-8000-000000000001' },
      },
    ],
    [
      'a change too big for one transaction',
      new ChangeTooLargeError('too big'),
      413,
      { error: 'change_too_large' },
    ],
    ['a tree that has gone', new TreeNotFoundError('gone'), 404, { error: 'not_found' }],
    ['something unexpected', new Error('boom'), 500, { error: 'internal_error' }],
  ])('turns %s into %i', async (_, error, status, body) => {
    const { records, repository } = fakeRecords()
    records.write.mockRejectedValue(error)

    const response = await post(appWith(repository), { changes: [newPerson()] })
    expect(response.status).toBe(status)
    expect(apiErrorSchema.parse(await response.json())).toEqual(body)
  })
})

describe('POST /changes: request bodies', () => {
  it('refuses a body over 1 MB before reading it', async () => {
    const { records, repository } = fakeRecords()
    const big = { changes: [{ ...newPerson(), record: { notes: ['x'.repeat(1_100_000)] } }] }

    const response = await post(appWith(repository), big)
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'request_too_large' })
    expect(records.write).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    const { records, repository } = fakeRecords()
    const response = await post(appWith(repository), '{"changes": [')
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      issues: [{ path: [], code: 'invalid_json' }],
    })
    expect(records.write).not.toHaveBeenCalled()
  })
})
