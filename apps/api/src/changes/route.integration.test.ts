import { randomUUID } from 'node:crypto'
import {
  apiErrorSchema,
  buildFamilyGraph,
  changesResponseSchema,
  familySchema,
  treeGraphSchema,
  type Family,
  type Person,
} from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import type { Unversioned } from '../records/repository.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)

// Made-up people (CLAUDE.md), and the synthetic sample family.

function newPerson(given = 'Ada'): Unversioned<Person> {
  return { id: randomUUID(), sex: 'female', names: [{ given, surname: 'Newcombe' }] }
}

function post(world: TestWorld, caller: Caller, body: unknown) {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/changes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function ok(response: Response) {
  expect(response.status).toBe(200)
  return changesResponseSchema.parse(await response.json())
}

async function graphOf(world: TestWorld) {
  const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
  return treeGraphSchema.parse(await response.json())
}

async function familyOf(world: TestWorld, id: string): Promise<Family> {
  const response = await callAs(
    app,
    world,
    'viewer',
    `/api/trees/${world.tree.treeId}/families/${id}`,
  )
  return familySchema.parse(await response.json())
}

/** A family as edited: the stored one without its version. */
function contentOf(family: Family): Unversioned<Family> {
  const content: Partial<Family> = { ...family }
  delete content.version
  return content as Unversioned<Family>
}

// Each group of tests gets trees of its own, so their tree versions don't meet.
const accessWorld = await seedWorld(table)
const editWorld = await seedWorld(table)
const raceWorld = await seedWorld(table)
const invalidWorld = await seedWorld(table)
const linksWorld = await seedWorld(table)
const theirPerson = newPerson()
const theirSource = { id: randomUUID(), title: 'Their register' }
await records.write(linksWorld.otherTree.treeId, [
  { action: 'create', type: 'person', record: theirPerson },
  { action: 'create', type: 'source', record: theirSource },
])
const relativesWorld = await seedWorld(table)
const relativesSample = await importSampleFamily(table, relativesWorld.tree.treeId)

describe('who may edit', () => {
  const world = accessWorld

  it.each(accessCases('editor'))('a %s gets %i', async (caller, status) => {
    const ada = newPerson()
    const response = await post(world, caller, {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    expect(response.status).toBe(status)
    const stored = await records.get(world.tree.treeId, 'person', ada.id)
    expect(stored === undefined).toBe(status !== 200)
  })

  it("can't edit another tree's records from their own tree", async () => {
    const theirs = newPerson()
    await records.write(world.otherTree.treeId, [
      { action: 'create', type: 'person', record: theirs },
    ])

    const response = await post(world, 'owner', {
      changes: [{ action: 'delete', type: 'person', id: theirs.id, version: 1 }],
    })
    expect(response.status).toBe(409)
    expect(await records.get(world.otherTree.treeId, 'person', theirs.id)).toBeDefined()
  })
})

describe('creating, updating and deleting', () => {
  const world = editWorld

  it('creates, updates and deletes each type of record, one tree version at a time', async () => {
    const ada = newPerson()
    const register = { id: randomUUID(), title: 'Parish register' }
    const union = { id: randomUUID(), partners: [ada.id], children: [] }

    const created = await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'create', type: 'person', record: ada },
          { action: 'create', type: 'source', record: register },
          { action: 'create', type: 'family', record: union },
        ],
      }),
    )
    expect(created).toEqual({
      treeVersion: 1,
      entryId: expect.any(String) as string,
      records: [
        { type: 'person', id: ada.id, version: 1 },
        { type: 'source', id: register.id, version: 1 },
        { type: 'family', id: union.id, version: 1 },
      ],
    })

    const cited = { ...ada, citations: [{ sourceId: register.id, page: 'folio 2' }] }
    const updated = await ok(
      await post(world, 'owner', {
        changes: [{ action: 'update', type: 'person', version: 1, record: cited }],
      }),
    )
    expect(updated).toEqual({
      treeVersion: 2,
      entryId: expect.any(String) as string,
      records: [{ type: 'person', id: ada.id, version: 2 }],
    })
    expect(await records.get(world.tree.treeId, 'person', ada.id)).toEqual({ ...cited, version: 2 })

    const deleted = await ok(
      await post(world, 'editor', {
        changes: [{ action: 'delete', type: 'family', id: union.id, version: 1 }],
      }),
    )
    expect(deleted).toEqual({
      treeVersion: 3,
      entryId: expect.any(String) as string,
      records: [{ type: 'family', id: union.id, deleted: true }],
    })
    expect(await records.get(world.tree.treeId, 'family', union.id)).toBeUndefined()
  })
})

describe('two people editing at once', () => {
  const world = raceWorld

  it('gives the second to save 409 with the current version, and keeps the first edit', async () => {
    const ada = newPerson()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: ada }])
    const first = { ...ada, names: [{ given: 'Ada', surname: 'First' }] }
    const second = { ...ada, names: [{ given: 'Ada', surname: 'Second' }] }

    await ok(
      await post(world, 'editor', {
        changes: [{ action: 'update', type: 'person', version: 1, record: first }],
      }),
    )
    const response = await post(world, 'owner', {
      changes: [{ action: 'update', type: 'person', version: 1, record: second }],
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'conflict',
      conflicts: [{ type: 'person', id: ada.id, reason: 'changed', currentVersion: 2 }],
    })
    expect((await records.get(world.tree.treeId, 'person', ada.id))?.names).toEqual(first.names)
  })

  it('refuses a stale delete and a create of an existing ID', async () => {
    const ada = newPerson()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: ada }])
    await records.write(world.tree.treeId, [
      { action: 'update', type: 'person', version: 1, record: ada },
    ])

    const staleDelete = await post(world, 'editor', {
      changes: [{ action: 'delete', type: 'person', id: ada.id, version: 1 }],
    })
    expect(staleDelete.status).toBe(409)
    const existing = await post(world, 'editor', {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    expect(await existing.json()).toEqual({
      error: 'conflict',
      conflicts: [{ type: 'person', id: ada.id, reason: 'exists', currentVersion: 2 }],
    })
  })
})

describe('invalid requests', () => {
  const world = invalidWorld

  it('refuses unknown fields and over-long text by path, without values, and writes nothing', async () => {
    const ada = { ...newPerson('Zebedee'), names: [{ given: 'Zebedee', surname: 'Q'.repeat(501) }] }
    const register = { id: randomUUID(), title: 'Register', shelf: 'Zebedee' }

    const response = await post(world, 'editor', {
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'source', record: register },
      ],
    })

    expect(response.status).toBe(400)
    const text = await response.text()
    expect(apiErrorSchema.parse(JSON.parse(text))).toEqual({
      error: 'invalid_request',
      issues: [
        { path: ['changes', 0, 'record', 'names', 0, 'surname'], code: 'too_big' },
        { path: ['changes', 1, 'record'], code: 'unrecognized_keys' },
      ],
    })
    expect(text).not.toContain('Zebedee')
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
  })
})

describe('links to records that are not there', () => {
  const world = linksWorld

  it.each([
    ['a person who does not exist', () => randomUUID(), 'person'],
    ["another tree's person", () => theirPerson.id, 'person'],
  ] as const)('refuses a family naming %s, and writes nothing', async (_, missingId, type) => {
    const ada = newPerson()
    const union = { id: randomUUID(), partners: [ada.id, missingId()], children: [] }

    const response = await post(world, 'editor', {
      changes: [
        { action: 'create', type: 'person', record: ada },
        { action: 'create', type: 'family', record: union },
      ],
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'conflict',
      conflicts: [{ type, id: union.partners[1], reason: 'missing' }],
    })
    expect(await records.get(world.tree.treeId, 'person', ada.id)).toBeUndefined()
  })

  it("refuses a citation of another tree's source", async () => {
    const ada = { ...newPerson(), citations: [{ sourceId: theirSource.id }] }
    const response = await post(world, 'editor', {
      changes: [{ action: 'create', type: 'person', record: ada }],
    })
    expect(await response.json()).toEqual({
      error: 'conflict',
      conflicts: [{ type: 'source', id: theirSource.id, reason: 'missing' }],
    })
  })

  it('refuses a request that deletes someone its own family still names', async () => {
    const ada = newPerson()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: ada }])
    const union = { id: randomUUID(), partners: [ada.id], children: [] }

    const response = await post(world, 'editor', {
      changes: [
        { action: 'create', type: 'family', record: union },
        { action: 'delete', type: 'person', id: ada.id, version: 1 },
      ],
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_reference',
      issues: [{ path: ['changes', 0, 'record', 'partners', 0], code: 'invalid_reference' }],
    })
  })
})

describe('deleting leaves no links behind', () => {
  it('takes a deleted person out of every family, in one change', async () => {
    const world = await seedWorld(table)
    const sample = await importSampleFamily(table, world.tree.treeId)
    const nathaniel = sample.idOf('I5')

    const result = await ok(
      await post(world, 'editor', {
        changes: [{ action: 'delete', type: 'person', id: nathaniel, version: 1 }],
      }),
    )

    // A child in F1, a partner in F3 and F5, and Jasper's step-father in F5.
    expect(result.treeVersion).toBe(1)
    expect(result.records.map((record) => sample.gedcomIdOf(record.id)).sort()).toEqual([
      'F1',
      'F3',
      'F5',
      'I5',
    ])
    const graph = await graphOf(world)
    expect(graph.people.map((person) => person.id)).not.toContain(nathaniel)
    expect(JSON.stringify(graph.families)).not.toContain(nathaniel)
    const f5 = await familyOf(world, sample.idOf('F5'))
    expect(f5.partners).toEqual([sample.idOf('I9')])
    expect(f5.children).toEqual([
      { personId: sample.idOf('I40') },
      { personId: sample.idOf('I14') },
    ])
  })

  it('deletes a family left with nobody in it', async () => {
    const world = await seedWorld(table)
    const sample = await importSampleFamily(table, world.tree.treeId)

    // F15 holds only Rosalind and Jasper.
    await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'delete', type: 'person', id: sample.idOf('I9'), version: 1 },
          { action: 'delete', type: 'person', id: sample.idOf('I40'), version: 1 },
        ],
      }),
    )
    expect(await records.get(world.tree.treeId, 'family', sample.idOf('F15'))).toBeUndefined()
  })

  it('takes every citation of a deleted source out of people and families', async () => {
    const world = await seedWorld(table)
    const sample = await importSampleFamily(table, world.tree.treeId)
    const register = sample.sourceIds[0] ?? ''
    const citing = async () =>
      JSON.stringify([
        ...(await records.list(world.tree.treeId, 'person')),
        ...(await records.list(world.tree.treeId, 'family')),
      ])
    expect(await citing()).toContain(register)

    await ok(
      await post(world, 'editor', {
        changes: [{ action: 'delete', type: 'source', id: register, version: 1 }],
      }),
    )
    expect(await citing()).not.toContain(register)
    expect(await records.get(world.tree.treeId, 'source', register)).toBeUndefined()
  })

  it('refuses a delete whose cascade is too big for one transaction, and changes nothing', async () => {
    const world = await seedWorld(table)
    const census = { id: randomUUID(), title: 'Census' }
    await records.write(world.tree.treeId, [{ action: 'create', type: 'source', record: census }])
    await records.putMany(
      world.tree.treeId,
      Array.from({ length: 100 }, () => ({
        type: 'person' as const,
        record: { ...newPerson(), citations: [{ sourceId: census.id }] },
      })),
    )

    const response = await post(world, 'editor', {
      changes: [{ action: 'delete', type: 'source', id: census.id, version: 1 }],
    })
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: 'change_too_large' })
    expect(await records.get(world.tree.treeId, 'source', census.id)).toBeDefined()
  })
})

describe('adding relatives to someone in the sample family, each in one change', () => {
  const world = relativesWorld
  const sample = relativesSample
  const graph = async () => {
    const tree = await graphOf(world)
    return buildFamilyGraph(tree.people, tree.families)
  }

  it('adds a partner to Gideon', async () => {
    const partner = newPerson('Ivy')
    const union = { id: randomUUID(), partners: [sample.idOf('I28'), partner.id], children: [] }
    await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'create', type: 'person', record: partner },
          { action: 'create', type: 'family', record: union },
        ],
      }),
    )
    expect((await graph()).partners(sample.idOf('I28'))).toEqual([
      { familyId: union.id, partnerId: partner.id },
    ])
  })

  it("adds a child to Oswin and Zoë's family", async () => {
    const child = newPerson('Pip')
    const f13 = await familyOf(world, sample.idOf('F13'))
    const withChild = { ...contentOf(f13), children: [...f13.children, { personId: child.id }] }
    await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'create', type: 'person', record: child },
          { action: 'update', type: 'family', version: f13.version, record: withChild },
        ],
      }),
    )
    const parents = (await graph()).parents(child.id).map((link) => link.personId)
    expect(parents.sort()).toEqual([sample.idOf('I19'), sample.idOf('I24')].sort())
  })

  it('adds both parents to Margery, who was in no family', async () => {
    const [mother, father] = [newPerson('Rose'), { ...newPerson('Tom'), sex: 'male' as const }]
    const union = {
      id: randomUUID(),
      partners: [father.id, mother.id],
      children: [{ personId: sample.idOf('I37') }],
    }
    await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'create', type: 'person', record: mother },
          { action: 'create', type: 'person', record: father },
          { action: 'create', type: 'family', record: union },
        ],
      }),
    )
    const parents = (await graph()).parents(sample.idOf('I37'))
    expect(parents.map((link) => link.personId).sort()).toEqual([father.id, mother.id].sort())
  })

  it("adds Jasper's unknown father to the family he has with his mother", async () => {
    const father = { ...newPerson('Ned'), sex: 'male' as const }
    const f15 = await familyOf(world, sample.idOf('F15'))
    const withFather = { ...contentOf(f15), partners: [father.id, ...f15.partners] }
    await ok(
      await post(world, 'editor', {
        changes: [
          { action: 'create', type: 'person', record: father },
          { action: 'update', type: 'family', version: f15.version, record: withFather },
        ],
      }),
    )
    const parents = (await graph())
      .parents(sample.idOf('I40'))
      .map((link) => [link.personId, link.relationship])
    expect(parents).toEqual(
      expect.arrayContaining([
        [father.id, 'birth'],
        [sample.idOf('I9'), 'birth'],
        [sample.idOf('I5'), 'step'],
      ]),
    )
  })
})
