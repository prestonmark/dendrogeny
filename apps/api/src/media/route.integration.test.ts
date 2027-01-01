import { randomUUID } from 'node:crypto'
import { mediaListSchema, mediaSchema, type MediaList } from '@dendrogeny/domain'
import { afterAll, describe, expect, it } from 'vitest'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { newPhoto } from '../testing/files.ts'

// The list of a tree's photos and documents (ADR 0015, #233). Made-up records only (CLAUDE.md).

const table = await createTestTable()
afterAll(() => table.drop())

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const world = await seedWorld(table)
const { treeId } = world.tree

const photo = newPhoto({ title: 'The mill', notes: ['Taken from the bridge.'] })
const unused = newPhoto()
const theirs = newPhoto()
const ada = { id: randomUUID(), sex: 'female' as const, names: [], media: [photo.id] }
const register = { id: randomUUID(), title: 'Register', media: [photo.id] }
await records.putMany(treeId, [
  { type: 'media', record: photo },
  { type: 'media', record: unused },
  { type: 'person', record: ada },
  { type: 'source', record: register },
])
await records.putMany(world.otherTree.treeId, [{ type: 'media', record: theirs }])

const listPath = (id: string) => `/api/trees/${id}/media`

async function listOf(response: Response): Promise<MediaList> {
  expect(response.status).toBe(200)
  return mediaListSchema.parse(await response.json())
}

describe('GET /api/trees/:treeId/media', () => {
  it.each(accessCases('viewer'))('gives a %s %i', async (caller, status) => {
    expect((await callAs(app, world, caller, listPath(treeId))).status).toBe(status)
  })

  it("lists this tree's media with their links, and none of another tree's", async () => {
    const list = await listOf(await callAs(app, world, 'viewer', listPath(treeId)))
    expect(list.treeVersion).toBe(0)
    expect(list.media).toHaveLength(2)
    const { notes, ...summary } = photo
    expect(notes).toHaveLength(1)
    const addedAt = expect.any(String) as unknown
    expect(list.media).toEqual(
      expect.arrayContaining([
        { ...summary, people: [ada.id], sources: [register.id], addedAt },
        { ...unused, addedAt },
      ]),
    )
  })

  it('says when each was added, which editing it does not change (#242)', async () => {
    const own = await seedWorld(table)
    const path = listPath(own.tree.treeId)
    const before = new Date().toISOString()
    const first = newPhoto()
    await records.write(own.tree.treeId, [{ action: 'create', type: 'media', record: first }])
    const second = newPhoto()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await records.write(own.tree.treeId, [{ action: 'create', type: 'media', record: second }])
    const added = async () => {
      const { media } = await listOf(await callAs(app, own, 'viewer', path))
      return new Map(media.map(({ id, addedAt }) => [id, addedAt ?? '']))
    }
    const times = await added()
    expect((times.get(first.id) ?? '') >= before).toBe(true)
    expect((times.get(second.id) ?? '') > (times.get(first.id) ?? '')).toBe(true)

    await records.write(own.tree.treeId, [
      { action: 'update', type: 'media', version: 1, record: { ...first, title: 'The mill' } },
    ])
    expect(await added()).toEqual(times)
  })

  it('answers 304 until the tree changes', async () => {
    const own = await seedWorld(table)
    const path = listPath(own.tree.treeId)
    const first = await callAs(app, own, 'viewer', path)
    const etag = first.headers.get('etag') ?? ''
    expect(etag).toBe('W/"0"')

    const again = { headers: { 'if-none-match': etag } }
    const unchanged = await callAs(app, own, 'viewer', path, again)
    expect(unchanged.status).toBe(304)
    expect(await unchanged.text()).toBe('')

    const added = newPhoto()
    await records.write(own.tree.treeId, [{ action: 'create', type: 'media', record: added }])
    const changed = await listOf(await callAs(app, own, 'viewer', path, again))
    expect(changed.media.map(({ id }) => id)).toEqual([added.id])
  })
})

describe('GET /api/trees/:treeId/media/:id', () => {
  const path = (id: string) => `${listPath(treeId)}/${id}`

  it.each(accessCases('viewer'))('gives a %s %i', async (caller, status) => {
    expect((await callAs(app, world, caller, path(photo.id))).status).toBe(status)
  })

  it("gives the full record, and 404 for another tree's", async () => {
    const response = await callAs(app, world, 'viewer', path(photo.id))
    expect(mediaSchema.parse(await response.json())).toEqual({ ...photo, version: 1 })
    expect((await callAs(app, world, 'viewer', path(theirs.id))).status).toBe(404)
  })
})
