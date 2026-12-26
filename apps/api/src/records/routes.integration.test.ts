import { randomUUID } from 'node:crypto'
import { PutCommand } from '@aws-sdk/lib-dynamodb'
import {
  apiErrorSchema,
  familySchema,
  parseDate,
  personSchema,
  sourceListSchema,
  sourceSchema,
  type Family,
  type Person,
  type Source,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { accessCases } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { createDynamoRecordRepository } from './dynamodb.ts'
import type { Unversioned } from './repository.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const world = await seedWorld(table)
const treeId = world.tree.treeId

// Made-up records (CLAUDE.md), with every kind of detail a full record can hold.

const register: Unversioned<Source> = {
  id: randomUUID(),
  gedcomId: 'S1',
  title: 'parish register of Esterland',
  author: 'A clerk',
  repository: { gedcomId: 'R1', name: 'County archive', callNumber: 'PR/12' },
  notes: ['Damaged pages'],
}
const census: Unversioned<Source> = { id: randomUUID(), title: 'Census of 1790' }
const almanac: Unversioned<Source> = { id: randomUUID(), title: 'Almanac' }

const ada: Unversioned<Person> = {
  id: randomUUID(),
  gedcomId: 'I1',
  sex: 'female',
  names: [
    { type: 'birth', given: 'Ada', surname: 'Fernsby', citations: [{ sourceId: register.id }] },
  ],
  events: [
    {
      type: 'birth',
      date: parseDate('ABT 1760').date,
      place: { name: 'Saint-Émile-sur-Lac', latitude: 45.5, longitude: -73.6 },
      citations: [{ sourceId: register.id, page: 'folio 4', quality: 3 }],
    },
  ],
  attributes: [{ type: 'occupation', value: 'Weaver' }],
  notes: ['A note'],
  raw: [{ tag: '_UID', value: 'ABC123', children: [] }],
}
const bo: Unversioned<Person> = { id: randomUUID(), sex: 'male', names: [{ given: 'Bo' }] }
const union: Unversioned<Family> = {
  id: randomUUID(),
  partners: [ada.id, bo.id],
  children: [],
  events: [{ type: 'marriage', date: parseDate('1782').date }],
}

/** A person in the other tree, whose ID is then asked for under this tree. */
const stranger: Unversioned<Person> = { id: randomUUID(), sex: 'unknown', names: [] }

await records.write(treeId, [
  { action: 'create', type: 'source', record: register },
  { action: 'create', type: 'source', record: census },
  { action: 'create', type: 'source', record: almanac },
  { action: 'create', type: 'person', record: ada },
  { action: 'create', type: 'person', record: bo },
  { action: 'create', type: 'family', record: union },
])
await records.write(world.otherTree.treeId, [
  { action: 'create', type: 'person', record: stranger },
  { action: 'create', type: 'source', record: { id: randomUUID(), title: 'Not yours' } },
])

const paths = {
  person: `/api/trees/${treeId}/people/${ada.id}`,
  family: `/api/trees/${treeId}/families/${union.id}`,
  source: `/api/trees/${treeId}/sources/${register.id}`,
  sources: `/api/trees/${treeId}/sources`,
}

describe('reading records: who may', () => {
  for (const [route, path] of Object.entries(paths)) {
    it.each(accessCases('viewer'))(`${route}: a %s gets %i`, async (caller, status) => {
      const response = await callAs(app, world, caller, path)
      expect(response.status).toBe(status)
    })
  }

  it("refuses a member of the other tree this tree's records, even by a known ID", async () => {
    const response = await callAs(app, world, 'otherTreeMember', paths.person)
    expect(response.status).toBe(403)
  })
})

describe('GET a person, family or source', () => {
  it('returns the full person, with its version', async () => {
    const response = await callAs(app, world, 'viewer', paths.person)
    expect(personSchema.parse(await response.json())).toEqual({ ...ada, version: 1 })
  })

  it('returns the full family, with its version', async () => {
    const response = await callAs(app, world, 'viewer', paths.family)
    expect(familySchema.parse(await response.json())).toEqual({ ...union, version: 1 })
  })

  it('returns the full source, with its version', async () => {
    const response = await callAs(app, world, 'viewer', paths.source)
    expect(sourceSchema.parse(await response.json())).toEqual({ ...register, version: 1 })
  })

  it('returns the latest version after an edit', async () => {
    const renamed = { ...bo, names: [{ given: 'Bo', surname: 'Fernsby' }] }
    await records.write(treeId, [{ action: 'update', type: 'person', version: 1, record: renamed }])

    const response = await callAs(app, world, 'editor', `/api/trees/${treeId}/people/${bo.id}`)
    expect(personSchema.parse(await response.json())).toEqual({ ...renamed, version: 2 })
  })

  it('tells browsers not to store it', async () => {
    const response = await callAs(app, world, 'viewer', paths.person)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('records that are not there', () => {
  const notFound = { error: 'not_found' }

  it.each([
    ['a person that does not exist', () => `/api/trees/${treeId}/people/${randomUUID()}`],
    ['a family that does not exist', () => `/api/trees/${treeId}/families/${randomUUID()}`],
    ['a source that does not exist', () => `/api/trees/${treeId}/sources/${randomUUID()}`],
    ["another tree's person, under this tree", () => `/api/trees/${treeId}/people/${stranger.id}`],
    ['a person asked for as a family', () => `/api/trees/${treeId}/families/${ada.id}`],
    ['a family asked for as a source', () => `/api/trees/${treeId}/sources/${union.id}`],
  ])('gets 404 for %s, with nothing to say which', async (_, path) => {
    const response = await callAs(app, world, 'owner', path())
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual(notFound)
  })
})

describe('malformed IDs', () => {
  it.each(['not-a-uuid', 'I1', '12345', `${ada.id}x`, ada.id.slice(0, -1)])(
    'gets 400 for %s, naming the field but not the value',
    async (id) => {
      const response = await callAs(app, world, 'viewer', `/api/trees/${treeId}/people/${id}`)
      expect(response.status).toBe(400)
      const body = apiErrorSchema.parse(await response.json())
      expect(body).toEqual({
        error: 'invalid_request',
        issues: [{ path: ['id'], code: 'invalid_format' }],
      })
    },
  )

  it.each([
    ['nonMember', 403],
    ['signedOut', 401],
  ] as const)('are checked after the role, so a %s gets %i', async (caller, status) => {
    const response = await callAs(app, world, caller, `/api/trees/${treeId}/people/not-a-uuid`)
    expect(response.status).toBe(status)
  })
})

describe('GET /api/trees/:treeId/sources', () => {
  it("lists every source's ID and title, by title, ignoring case", async () => {
    const response = await callAs(app, world, 'viewer', paths.sources)
    expect(sourceListSchema.parse(await response.json())).toEqual({
      sources: [
        { id: almanac.id, title: 'Almanac' },
        { id: census.id, title: 'Census of 1790' },
        { id: register.id, title: 'parish register of Esterland' },
      ],
    })
  })

  it('lists nothing for a tree with no sources', async () => {
    const empty = await seedWorld(table)
    const response = await callAs(app, empty, 'viewer', `/api/trees/${empty.tree.treeId}/sources`)
    expect(await response.json()).toEqual({ sources: [] })
  })

  it('sends only IDs and titles', async () => {
    const response = await callAs(app, world, 'viewer', paths.sources)
    const text = await response.text()
    expect(text).not.toContain('Damaged pages')
    expect(text).not.toContain('County archive')
  })
})

describe('a stored record that fails its schema', () => {
  it('gets a plain 500, without its contents', async () => {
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

    const response = await callAs(app, world, 'viewer', `/api/trees/${treeId}/people/${id}`)
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ error: 'internal_error' })
    expect(text).not.toContain('Zebedee')
  })
})
