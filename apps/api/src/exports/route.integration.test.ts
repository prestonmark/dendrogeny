import { randomUUID } from 'node:crypto'
import { exportResponseSchema, parseDate, type Person } from '@dendrogeny/domain'
import { importGedcom, readGedcom, type ImportedTree } from '@dendrogeny/gedcom'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalApp, LOCAL_TRANSFERS_BUCKET } from '../local/app.ts'
import type { LocalBucketFiles } from '../local/bucket.ts'
import { contentDisposition } from './names.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { addFile, newPhoto } from '../testing/files.ts'
import { importSampleFamily } from '../testing/sample.ts'

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const exportFiles: LocalBucketFiles = new Map()
const app = createLocalApp(table, { transferFiles: exportFiles })
const records = createDynamoRecordRepository(table)

function startExport(world: TestWorld, caller: Caller = 'viewer') {
  return callAs(app, world, caller, `/api/trees/${world.tree.treeId}/exports`, { method: 'POST' })
}

async function exported(world: TestWorld, caller: Caller = 'viewer') {
  const response = await startExport(world, caller)
  expect(response.status).toBe(200)
  const body = exportResponseSchema.parse(await response.json())
  const file = exportFiles.get(`exports/${world.tree.treeId}/${body.exportId}.ged`)
  if (!file) throw new Error('The export was not saved')
  return { body, file }
}

function reimport(bytes: Uint8Array): ImportedTree {
  const read = readGedcom(bytes)
  if (!read.ok) throw new Error(`The export should read: ${read.error}`)
  return importGedcom(read.file, { newId: randomUUID })
}

const byGedcomId = <T extends { gedcomId?: string | undefined }>(records: T[]) =>
  [...records].sort((a, b) =>
    (a.gedcomId ?? '\uffff').localeCompare(b.gedcomId ?? '\uffff', 'en', { numeric: true }),
  )

/**
 * A tree with records in GEDCOM ID order, IDs replaced by their kind and position, GEDCOM IDs
 * left out and dates without the text they were read from, so two imports can be compared.
 */
function comparable(tree: Pick<ImportedTree, 'people' | 'families' | 'sources' | 'otherRecords'>) {
  const people = byGedcomId(tree.people)
  const families = byGedcomId(tree.families)
  const sources = byGedcomId(tree.sources)
  const labels = new Map<string, string>()
  people.forEach((person, index) => labels.set(person.id, `person ${String(index)}`))
  families.forEach((family, index) => labels.set(family.id, `family ${String(index)}`))
  sources.forEach((source, index) => labels.set(source.id, `source ${String(index)}`))
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip)
    if (typeof value === 'string') return labels.get(value) ?? value
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !['gedcomId', 'original', 'version'].includes(key))
        .map(([key, child]) => [labels.get(key) ?? key, strip(child)]),
    )
  }
  return strip({ people, families, sources, otherRecords: tree.otherRecords })
}

/** A world whose tree holds the sample family, with its records kept raw, as an import leaves it. */
async function sampleWorld() {
  const world = await seedWorld(table)
  const sample = await importSampleFamily(table, world.tree.treeId)
  await records.putRawRecords(world.tree.treeId, sample.imported.otherRecords)
  return { world, sample }
}

describe('who may export', () => {
  it.each(accessCases('viewer'))('a %s gets %i', async (caller, status) => {
    const world = await seedWorld(table)
    expect((await startExport(world, caller)).status).toBe(status)
  })

  it("can't export another tree from their own", async () => {
    const world = await seedWorld(table)
    const before = exportFiles.size
    expect((await startExport(world, 'otherTreeMember')).status).toBe(403)
    expect(exportFiles.size).toBe(before)
  })
})

describe('exporting', () => {
  it('gives back the sample family when read and imported again', async () => {
    const { world, sample } = await sampleWorld()
    const { file } = await exported(world)
    const again = reimport(file.bytes)

    expect(comparable(again)).toEqual(comparable(sample.imported))
    expect(byGedcomId(again.people).map((person) => person.gedcomId)).toEqual(
      byGedcomId(sample.imported.people).map((person) => person.gedcomId),
    )
    expect(again.warnings).toEqual([])
    expect(again.report.problems).toEqual([])
  })

  it('gives every record the same ID when the download is imported again (#194)', async () => {
    const { world } = await sampleWorld()
    const { file } = await exported(world)
    const again = reimport(file.bytes)

    const ids = async (type: 'person' | 'family' | 'source') =>
      (await records.list(world.tree.treeId, type)).map((record) => record.id).sort()
    expect(again.people.map((person) => person.id).sort()).toEqual(await ids('person'))
    expect(again.families.map((family) => family.id).sort()).toEqual(await ids('family'))
    expect(again.sources.map((source) => source.id).sort()).toEqual(await ids('source'))
  })

  it('writes records in the order of their GEDCOM IDs, as the file had them', async () => {
    const { world } = await sampleWorld()
    const { file } = await exported(world)
    const text = new TextDecoder().decode(file.bytes)
    const people = [...text.matchAll(/^0 @(I\d+)@ INDI$/gm)].map((match) => match[1])
    expect(people.slice(0, 3)).toEqual(['I1', 'I2', 'I3'])
    expect(people).toHaveLength(40)
  })

  it('includes people added in the app, after the imported ones', async () => {
    const { world } = await sampleWorld()
    const added: Omit<Person, 'version'> = {
      id: randomUUID(),
      sex: 'female',
      names: [{ given: 'Ada', surname: 'Fernsby' }],
      events: [{ type: 'birth', date: parseDate('1801').date }],
    }
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: added }])

    const again = reimport((await exported(world)).file.bytes)
    expect(again.people).toHaveLength(41)
    expect(again.people.at(-1)?.names).toEqual([{ given: 'Ada', surname: 'Fernsby' }])
  })

  /** Ada, added with a photo of her in the same change, and the photo's title. */
  async function addWithPhoto(world: TestWorld) {
    const { treeId } = world.tree
    const photo = newPhoto({
      title: 'Outside the mill',
      date: parseDate('ABT 1890').date,
      place: { name: 'Little Fenwick' },
      notes: ['By the wheel.'],
    })
    await addFile(table, treeId, photo)
    const ada = {
      id: randomUUID(),
      sex: 'female' as const,
      names: [{ given: 'Ada', surname: 'Fernsby' }],
      media: [photo.id],
    }
    await records.write(treeId, [
      { action: 'create', type: 'media', record: photo },
      { action: 'create', type: 'person', record: ada },
    ])
    return { photo, ada }
  }

  it('names each photo, with its details and its people, without the file itself (#244)', async () => {
    const { world } = await sampleWorld()
    const { photo, ada } = await addWithPhoto(world)
    // A photo of another tree never shows in this one's.
    const { photo: elsewhere } = await addWithPhoto(await seedWorld(table))

    const text = new TextDecoder().decode((await exported(world)).file.bytes)
    const uid = (id: string) => id.replaceAll('-', '').toUpperCase()
    const record = text.split(/^(?=0 )/m).find((each) => each.includes(uid(photo.id))) ?? ''
    const xref = /^0 (@M\d+@) OBJE$/m.exec(record)?.[1] ?? ''
    expect(record.trimEnd().split('\n')).toEqual([
      `0 ${xref} OBJE`,
      `1 FILE media/${photo.fileId}.jpg`,
      '2 FORM jpg',
      '2 TITL Outside the mill',
      '1 _DATE ABT 1890',
      '1 _PLAC Little Fenwick',
      '1 NOTE By the wheel.',
      `1 _UID ${uid(photo.id)}`,
    ])
    const person = text.split(/^(?=0 )/m).find((each) => each.includes(uid(ada.id)))
    expect(person).toContain(`1 OBJE ${xref}\n`)
    expect(text).not.toContain(uid(elsewhere.id))
  })

  it('exports an empty tree as a file other programs can read', async () => {
    const world = await seedWorld(table)
    const again = reimport((await exported(world)).file.bytes)
    expect(again.people).toEqual([])
    expect(again.report.problems).toEqual([])
  })

  it('names the file after the tree and the day, and returns a link to that export only', async () => {
    const world = await seedWorld(table)
    const before = Date.now()
    const { body, file } = await exported(world)

    const day = new Date().toISOString().slice(0, 10)
    expect(body.fileName).toBe(`Test tree ${day}.ged`)
    expect(file.contentDisposition).toBe(contentDisposition(body.fileName))

    const url = new URL(body.url)
    expect(url.origin).toBe('http://127.0.0.1:3001')
    expect(url.pathname).toBe(
      `/${LOCAL_TRANSFERS_BUCKET}/exports/${world.tree.treeId}/${body.exportId}.ged`,
    )
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900')
    expect(body.url).not.toContain('Test')

    const expiry = Date.parse(body.expiresAt)
    expect(expiry).toBeGreaterThanOrEqual(before + 900_000 - 1000)
    expect(expiry).toBeLessThanOrEqual(Date.now() + 900_000)
  })

  it('gives every export its own ID and file', async () => {
    const world = await seedWorld(table)
    const first = await exported(world)
    const second = await exported(world)
    expect(first.body.exportId).not.toBe(second.body.exportId)
  })

  it('logs IDs, counts and sizes, never the file name or anything in it', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const { world, sample } = await sampleWorld()
    await addWithPhoto(world)
    const { body } = await exported(world)

    const text = logged.join('\n')
    expect(text).toContain(body.exportId)
    expect(text).toContain('"people":41')
    expect(text).toContain('"media":1')
    for (const secret of ['Test tree', 'mill', 'Fenwick', 'wheel']) {
      expect(text).not.toContain(secret)
    }
    const words = sample.imported.people
      .flatMap((person) => person.names.flatMap((name) => [name.given, name.surname]))
      .filter((word): word is string => word !== undefined && word.length >= 4)
    for (const word of words) expect(text).not.toContain(word)
  })

  it('exports a 10,000-person tree well within the API function’s 10 seconds', async () => {
    const world = await seedWorld(table)
    const people = Array.from({ length: 10_000 }, (_, index) => ({
      type: 'person' as const,
      record: {
        id: randomUUID(),
        gedcomId: `I${String(index + 1)}`,
        sex: 'unknown' as const,
        names: [{ given: `Given${String(index)}`, surname: 'Fernsby' }],
        events: [{ type: 'birth' as const, date: parseDate(String(1700 + (index % 200))).date }],
      },
    }))
    const families = Array.from({ length: 5_000 }, (_, index) => ({
      type: 'family' as const,
      record: {
        id: randomUUID(),
        gedcomId: `F${String(index + 1)}`,
        partners: [people[index * 2]?.record.id ?? '', people[index * 2 + 1]?.record.id ?? ''],
        children: [],
      },
    }))
    await records.putMany(world.tree.treeId, [...people, ...families])

    const started = Date.now()
    const { file } = await exported(world)
    const elapsed = Date.now() - started

    expect(reimport(file.bytes).people).toHaveLength(10_000)
    expect(elapsed).toBeLessThan(10_000)
  }, 120_000)
})
