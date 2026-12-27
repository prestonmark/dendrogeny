import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { buildFamilyGraph, treeGraphSchema, type TreeGraph } from '@dendrogeny/domain'
import { importGedcom, readGedcom } from '@dendrogeny/gedcom'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)

/** The synthetic sample family, imported into the world's tree. */
const world = await seedWorld(table)
const bytes = await readFile(
  new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
)
const read = readGedcom(bytes)
if (!read.ok) throw new Error(read.error)
const sample = importGedcom(read.file, { newId: randomUUID })
await records.putMany(world.tree.treeId, [
  ...sample.people.map((record) => ({ type: 'person' as const, record })),
  ...sample.families.map((record) => ({ type: 'family' as const, record })),
  ...sample.sources.map((record) => ({ type: 'source' as const, record })),
])

/** Record IDs by GEDCOM ID, and back, so tests can name people as the fixture's README does. */
const idOf = new Map(
  [...sample.people, ...sample.families].map((record) => [record.gedcomId ?? '', record.id]),
)
const gedcomIdOf = new Map([...idOf].map(([gedcomId, id]) => [id, gedcomId]))

const graphPath = (treeId: string) => `/api/trees/${treeId}/graph`

async function graphOf(response: Response): Promise<TreeGraph> {
  expect(response.status).toBe(200)
  return treeGraphSchema.parse(await response.json())
}

describe('GET /api/trees/:treeId/graph', () => {
  it.each(accessCases('viewer'))('gives a %s %i', async (caller, status) => {
    const response = await callAs(app, world, caller, graphPath(world.tree.treeId))
    expect(response.status).toBe(status)
  })

  it("refuses a member of one tree the other tree's graph", async () => {
    const response = await callAs(app, world, 'viewer', graphPath(world.otherTree.treeId))
    expect(response.status).toBe(403)
  })

  it('returns everyone in the sample family, and every family', async () => {
    const graph = await graphOf(await callAs(app, world, 'viewer', graphPath(world.tree.treeId)))
    expect(graph.treeVersion).toBe(0)
    expect(graph.people).toHaveLength(40)
    expect(graph.families).toHaveLength(15)
  })

  it('gives display names and life events from the sample records', async () => {
    const graph = await graphOf(await callAs(app, world, 'viewer', graphPath(world.tree.treeId)))
    const byGedcomId = (gedcomId: string) => {
      const found = graph.people.find((graphPerson) => graphPerson.id === idOf.get(gedcomId))
      if (!found) throw new Error(`No ${gedcomId} in the graph`)
      const rest: Partial<typeof found> = { ...found }
      delete rest.id
      return rest
    }

    expect(byGedcomId('I1')).toEqual({
      sex: 'male',
      name: 'Josiah Quillfeather',
      birth: { type: 'birth', date: '15 March 1700/01', year: 1701 },
      death: { type: 'death', date: '3 February 1749 (Julian)', year: 1749 },
    })
    expect(byGedcomId('I7')).toEqual({
      sex: 'female',
      name: 'Charity Bramblewick',
      otherNames: ['Charity Quillfeather'],
      birth: {
        type: 'birth',
        date: 'between 1727 and 1730',
        year: 1727,
        qualifier: 'between',
        endYear: 1730,
      },
      death: { type: 'death', date: '1755', year: 1755 },
    })
    expect(byGedcomId('I10').name).toBe('Silas Quillfeather')
    expect(byGedcomId('I10').birth).toEqual({ type: 'birth', date: 'March 1752', year: 1752 })
    expect(byGedcomId('I12').death?.year).toBe(1825)
    expect(byGedcomId('I24')).toEqual({
      sex: 'female',
      name: 'Zoë de Larkspur',
      birth: { type: 'birth', date: '12 Brumaire year 2 (French Republican)' },
    })
    expect(byGedcomId('I31').name).toBe('Rupert Quillfeather Esq.')
    expect(byGedcomId('I31').birth).toEqual({ type: 'birth', date: 'during the great frost' })
    expect(byGedcomId('I38')).toEqual({
      sex: 'unknown',
      name: 'Wickersham',
      birth: { type: 'birth', date: '4 June 1805', year: 1805 },
      death: { type: 'death', date: '4 June 1805', year: 1805 },
    })
    expect(byGedcomId('I39')).toEqual({ sex: 'unknown', name: 'Wren' })
  })

  it('gives each child their relationship to each parent, for buildFamilyGraph', async () => {
    const graph = await graphOf(await callAs(app, world, 'viewer', graphPath(world.tree.treeId)))
    const family = buildFamilyGraph(graph.people, graph.families)

    // Oswin I19: born to Barnaby and Winifred (F7), adopted by Cuthbert in F8.
    const parents = family
      .parents(idOf.get('I19') ?? '')
      .map((link) => [
        gedcomIdOf.get(link.familyId),
        gedcomIdOf.get(link.personId),
        link.relationship,
      ])
      .sort()
    expect(parents).toEqual([
      ['F7', 'I13', 'birth'],
      ['F7', 'I15', 'birth'],
      ['F8', 'I15', 'birth'],
      ['F8', 'I16', 'adopted'],
    ])
  })

  it('leaves out notes, sources and other details', async () => {
    const response = await callAs(app, world, 'viewer', graphPath(world.tree.treeId))
    const text = await response.text()
    expect(text).not.toContain('"notes"')
    expect(text).not.toContain('"citations"')
    expect(text).not.toContain('"raw"')
    expect(text).not.toContain('gedcomId')
  })
})

describe('the graph ETag', () => {
  it('is the tree version, and a matching If-None-Match gets 304 with no body', async () => {
    const first = await callAs(app, world, 'viewer', graphPath(world.tree.treeId))
    expect(first.headers.get('etag')).toBe('W/"0"')

    const again = await callAs(app, world, 'viewer', graphPath(world.tree.treeId), {
      headers: { 'if-none-match': 'W/"0"' },
    })
    expect(again.status).toBe(304)
    expect(again.headers.get('etag')).toBe('W/"0"')
    expect(await again.text()).toBe('')
  })

  it('changes when the tree changes', async () => {
    const empty = await seedWorld(table)
    const before = await callAs(app, empty, 'editor', graphPath(empty.tree.treeId))
    expect(await graphOf(before)).toEqual({ treeVersion: 0, people: [], families: [] })

    await records.write(empty.tree.treeId, [
      { action: 'create', type: 'person', record: { id: randomUUID(), sex: 'female', names: [] } },
    ])
    const after = await callAs(app, empty, 'editor', graphPath(empty.tree.treeId), {
      headers: { 'if-none-match': before.headers.get('etag') ?? '' },
    })
    expect(after.headers.get('etag')).toBe('W/"1"')
    const graph = await graphOf(after)
    expect(graph.treeVersion).toBe(1)
    expect(graph.people).toHaveLength(1)
  })

  it('is checked only after the role, so a non-member learns nothing from it', async () => {
    const response = await callAs(app, world, 'nonMember', graphPath(world.tree.treeId), {
      headers: { 'if-none-match': 'W/"0"' },
    })
    expect(response.status).toBe(403)
  })
})

describe('graph responses', () => {
  it.each([
    ['a full graph', 'viewer', {}, 200],
    ['an unchanged graph', 'viewer', { 'if-none-match': 'W/"0"' }, 304],
    ['a refusal', 'nonMember', {}, 403],
    ['a signed-out caller', 'signedOut', {}, 401],
  ] as const)('tell browsers not to store %s', async (_, caller, headers, status) => {
    const response = await callAs(app, world, caller, graphPath(world.tree.treeId), { headers })
    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('are compressed when the browser accepts it', async () => {
    const plain = await callAs(app, world, 'viewer', graphPath(world.tree.treeId))
    expect(plain.headers.get('content-encoding')).toBeNull()

    const compressed = await callAs(app, world, 'viewer', graphPath(world.tree.treeId), {
      headers: { 'accept-encoding': 'gzip, deflate, br' },
    })
    expect(compressed.headers.get('content-encoding')).toBe('gzip')
    const body = gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString('utf8')
    expect(JSON.parse(body)).toEqual(await plain.json())
  })
})
