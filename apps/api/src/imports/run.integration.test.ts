import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  apiErrorSchema,
  importJobSchema,
  startImportResponseSchema,
  treeGraphSchema,
  type Person,
} from '@dendrogeny/domain'
import { importGedcom, readGedcom } from '@dendrogeny/gedcom'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createDynamoHistoryRepository } from '../history/dynamodb.ts'
import { createLocalApp } from '../local/app.ts'
import { createDynamoRecordRepository } from '../records/dynamodb.ts'
import { TreeBusyError, type RecordRepository, type Unversioned } from '../records/repository.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { createMemoryUploadStore } from '../testing/uploads.ts'
import { createDynamoImportRepository } from './dynamodb.ts'
import { runImport } from './run.ts'
import { IMPORT_TIMEOUT_SECONDS } from './state.ts'

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const app = createLocalApp(table)
const records = createDynamoRecordRepository(table)
const imports = createDynamoImportRepository(table)
/** As the import function's role reaches the table (#230). */
const asFunction = {
  records: createDynamoRecordRepository(table.asRole('import')),
  imports: createDynamoImportRepository(table.asRole('import')),
}
const history = createDynamoHistoryRepository(table)

/** The tree's history entries, newest first, as stored. */
async function entriesOf(world: TestWorld) {
  return (await history.list(world.tree.treeId, { limit: 50 })).entries
}

const fixture = (name: string) =>
  readFile(new URL(`../../../../fixtures/synthetic/${name}`, import.meta.url))

// Made-up GEDCOM (CLAUDE.md).
const gedcom = (...lines: string[]) =>
  new TextEncoder().encode(
    ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', ...lines, '0 TRLR', ''].join('\n'),
  )
const tiny = gedcom('0 @I1@ INDI', '1 NAME Ada /Fernsby/')

/** Starts an import through the API as the owner, and puts the file where S3 would. */
async function uploaded(world: TestWorld, bytes: Uint8Array, files = createMemoryUploadStore()) {
  const response = await callAs(app, world, 'owner', `/api/trees/${world.tree.treeId}/imports`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size: Math.max(bytes.length, 1) }),
  })
  expect(response.status).toBe(201)
  const { importId } = startImportResponseSchema.parse(await response.json())
  const key = `imports/${world.tree.treeId}/${importId}`
  files.put(key, bytes)
  const upload = { treeId: world.tree.treeId, importId, key, size: bytes.length }
  return { upload, files, importId }
}

function run(
  upload: Parameters<typeof runImport>[1],
  files: ReturnType<typeof createMemoryUploadStore>,
  repository: RecordRepository = asFunction.records,
) {
  return runImport({ ...asFunction, records: repository, files }, upload)
}

async function jobOf(world: TestWorld, importId: string) {
  const response = await callAs(
    app,
    world,
    'owner',
    `/api/trees/${world.tree.treeId}/imports/${importId}`,
  )
  expect(response.status).toBe(200)
  return importJobSchema.parse(await response.json())
}

async function everything(treeId: string) {
  const [people, families, sources, raw] = await Promise.all([
    records.list(treeId, 'person'),
    records.list(treeId, 'family'),
    records.list(treeId, 'source'),
    records.listRawRecords(treeId),
  ])
  return { people, families, sources, raw }
}

/** The tree is as it was before the import, apart from its version. */
async function expectEmpty(treeId: string) {
  expect(await records.hasRecords(treeId)).toBe(false)
  const all = await everything(treeId)
  expect([all.people, all.families, all.sources, all.raw]).toEqual([[], [], [], []])
}

const newPerson = (): Unversioned<Person> => ({ id: randomUUID(), sex: 'unknown', names: [] })

describe('importing the synthetic sample files', () => {
  it.each(['sample-family-5.5.1.ged', 'sample-family-7.0.ged'])(
    'imports %s whole, with the report gedcom-report gives',
    async (name) => {
      const bytes = await fixture(name)
      const read = readGedcom(bytes)
      if (!read.ok) throw new Error(`${name} should read`)
      const expected = importGedcom(read.file, { newId: randomUUID })

      const world = await seedWorld(table)
      const { upload, files, importId } = await uploaded(world, bytes)
      expect(await run(upload, files)).toBe('done')

      const job = await jobOf(world, importId)
      expect(job.state).toBe('done')
      if (job.state !== 'done') return
      expect(job.report).toEqual(expected.report)

      const all = await everything(world.tree.treeId)
      expect(all.people).toHaveLength(expected.people.length)
      expect(all.families).toHaveLength(expected.families.length)
      expect(all.sources).toHaveLength(expected.sources.length)
      expect(all.raw).toEqual(expected.otherRecords)
      expect(all.people.map((person) => person.gedcomId).sort()).toEqual(
        expected.people.map((person) => person.gedcomId).sort(),
      )
    },
  )

  it('stores each record under the permanent ID its file gives it (#194)', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(
      world,
      gedcom(
        '0 @I1@ INDI',
        '1 NAME Ada /Fernsby/',
        '1 _UID 6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3C',
        '0 @I2@ INDI',
        '1 NAME Bram /Fernsby/',
      ),
    )
    expect(await run(upload, files)).toBe('done')

    const { people } = await everything(world.tree.treeId)
    const ada = people.find((person) => person.gedcomId === 'I1')
    expect(ada?.id).toBe('6f1c2a9e-0b7d-4e3a-9c5b-8d7e6f1a2b3c')
    expect(ada?.raw).toBeUndefined()
    // Bram has no _UID, so he gets a new one.
    const bram = people.find((person) => person.gedcomId === 'I2')
    expect(bram?.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(bram?.id).not.toBe(ada?.id)
  })

  it('shows everyone in the graph, at the tree version after one increase', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(world, await fixture('sample-family-5.5.1.ged'))
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(0)
    await run(upload, files)

    const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
    const graph = treeGraphSchema.parse(await response.json())
    expect(graph.treeVersion).toBe(1)
    expect(graph.people).toHaveLength(40)
    expect(graph.families).toHaveLength(15)
  })

  it('deletes the uploaded file, and lets members edit again', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(world, tiny)
    await run(upload, files)

    expect(files.has(upload.key)).toBe(false)
    const result = await records.write(world.tree.treeId, [
      { action: 'create', type: 'person', record: newPerson() },
    ])
    expect(result.treeVersion).toBe(2)
  })

  it('logs IDs, counts and durations, never names or text from the file', async () => {
    const logged: string[] = []
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    }
    const bytes = await fixture('sample-family-5.5.1.ged')
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(world, bytes)
    await run(upload, files)

    const text = logged.join('\n')
    expect(text).toContain(importId)
    expect(text).toContain('"people":40')
    expect(text).toMatch(/"durationMs":\d+/)
    const people = await records.list(world.tree.treeId, 'person')
    const words = people
      .flatMap((person) => person.names.flatMap((name) => [name.given, name.surname]))
      .filter((word): word is string => word !== undefined && word.length >= 4)
    expect(words.length).toBeGreaterThan(20)
    for (const word of words) expect(text).not.toContain(word)
  })
})

describe('a file that fails', () => {
  it.each([
    ['text that is not GEDCOM', new TextEncoder().encode('Just some notes\n'), 'unreadable_file'],
    ['blank lines only', new TextEncoder().encode('\n\n  \n'), 'unreadable_file'],
    ['a zip archive', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]), 'unreadable_file'],
    [
      'ANSEL text',
      new TextEncoder().encode(
        ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR ANSEL', '0 TRLR', ''].join('\n'),
      ),
      'unsupported_encoding',
    ],
    [
      'a person too large to store',
      gedcom(
        '0 @I1@ INDI',
        '1 NAME Ada /Fernsby/',
        ...Array.from({ length: 18 }, () => `1 NOTE ${'x'.repeat(19_000)}`),
      ),
      'record_too_large',
    ],
  ])('fails the job for %s, leaving the tree empty', async (_, bytes, failure) => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(world, bytes)
    expect(await run(upload, files)).toBe('failed')

    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed', failure })
    await expectEmpty(world.tree.treeId)
    expect(files.has(upload.key)).toBe(false)
    // The version increases even so, so browsers that saw part of an import load it again.
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('fails a file larger than the size the owner stated, without reading it', async () => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(world, tiny)
    const read = vi.spyOn(files, 'read')
    expect(await run({ ...upload, size: upload.size + 1 }, files)).toBe('failed')

    expect(read).not.toHaveBeenCalled()
    expect(await jobOf(world, importId)).toMatchObject({ failure: 'file_too_large' })
    expect(files.has(upload.key)).toBe(false)
  })

  it('fails when the tree is no longer empty, and keeps what was there', async () => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(world, tiny)
    const added = newPerson()
    await records.write(world.tree.treeId, [{ action: 'create', type: 'person', record: added }])

    expect(await run(upload, files)).toBe('failed')
    expect(await jobOf(world, importId)).toMatchObject({ failure: 'tree_not_empty' })
    const people = await records.list(world.tree.treeId, 'person')
    expect(people.map((person) => person.id)).toEqual([added.id])
    expect(await records.listRawRecords(world.tree.treeId)).toEqual([])
  })

  it('deletes everything it wrote when storage fails partway', async () => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(
      world,
      await fixture('sample-family-5.5.1.ged'),
    )
    let calls = 0
    const failing: RecordRepository = {
      ...records,
      putMany: async (treeId, batch) => {
        calls += 1
        if (calls === 2) throw new Error('Storage failed')
        await records.putMany(treeId, batch)
      },
    }

    expect(await run(upload, files, failing)).toBe('failed')
    expect(calls).toBe(2)
    expect(await jobOf(world, importId)).toMatchObject({ failure: 'internal_error' })
    await expectEmpty(world.tree.treeId)
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
    expect(files.has(upload.key)).toBe(false)
  })
})

describe("the tree's history (#209)", () => {
  it('records an import that finished, with its counts, by whoever started it', async () => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(
      world,
      await fixture('sample-family-5.5.1.ged'),
    )
    expect(await run(upload, files)).toBe('done')

    expect(await entriesOf(world)).toEqual([
      {
        entryId: expect.any(String) as string,
        at: expect.any(String) as string,
        kind: 'import',
        userId: world.users.owner,
        importId,
        outcome: 'done',
        counts: { people: 40, families: 15, sources: 3 },
      },
    ])
  })

  it('records an import that failed while running, with why, and adds no edit entries', async () => {
    const world = await seedWorld(table)
    const { upload, files, importId } = await uploaded(world, new TextEncoder().encode('Notes\n'))
    expect(await run(upload, files)).toBe('failed')

    expect(await entriesOf(world)).toEqual([
      expect.objectContaining({
        kind: 'import',
        userId: world.users.owner,
        importId,
        outcome: 'failed',
        failure: 'unreadable_file',
      }),
    ])
  })

  it('records nothing for a job that never ran, or an event that came twice', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(world, tiny)
    expect(await run(upload, files)).toBe('done')
    files.put(upload.key, tiny)
    expect(await run(upload, files)).toBe('skipped')

    // A job whose upload came while another import held the tree.
    const waitingId = randomUUID()
    await imports.create({
      treeId: world.tree.treeId,
      id: waitingId,
      state: 'waiting',
      createdBy: world.users.owner,
      size: tiny.length,
      createdAt: new Date().toISOString(),
      uploadExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    await imports.fail(world.tree.treeId, waitingId, 'tree_not_empty', new Date())

    expect((await entriesOf(world)).map((entry) => entry.kind)).toEqual(['import'])
  })
})

describe('events S3 delivers more than once, or for no job', () => {
  it('imports an upload once when the event comes twice in a row', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(world, tiny)
    expect(await run(upload, files)).toBe('done')
    files.put(upload.key, tiny)
    expect(await run(upload, files)).toBe('skipped')

    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(1)
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('imports an upload once when two events arrive together', async () => {
    const world = await seedWorld(table)
    const { upload, files } = await uploaded(world, await fixture('sample-family-5.5.1.ged'))
    const outcomes = await Promise.all([run(upload, files), run(upload, files)])

    expect(outcomes.sort()).toEqual(['done', 'skipped'])
    expect(await records.list(world.tree.treeId, 'person')).toHaveLength(40)
    expect(await records.getTreeVersion(world.tree.treeId)).toBe(1)
  })

  it('skips an upload with no job, and deletes the file', async () => {
    const world = await seedWorld(table)
    const files = createMemoryUploadStore()
    const key = `imports/${world.tree.treeId}/${randomUUID()}`
    files.put(key, tiny)
    const importId = key.split('/')[2] ?? ''

    expect(await run({ treeId: world.tree.treeId, importId, key, size: tiny.length }, files)).toBe(
      'skipped',
    )
    expect(files.has(key)).toBe(false)
    await expectEmpty(world.tree.treeId)
  })

  it('fails the second of two uploads while the first runs, as the tree will not be empty', async () => {
    const world = await seedWorld(table)
    const first = await uploaded(world, tiny)
    // A second owner's job, started before the first upload arrived.
    const secondId = randomUUID()
    await imports.create({
      treeId: world.tree.treeId,
      id: secondId,
      state: 'waiting',
      createdBy: world.users.owner,
      size: tiny.length,
      createdAt: new Date().toISOString(),
      uploadExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    expect(await imports.start(world.tree.treeId, first.importId, new Date())).toBe('started')

    const key = `imports/${world.tree.treeId}/${secondId}`
    first.files.put(key, tiny)
    const second = { treeId: world.tree.treeId, importId: secondId, key, size: tiny.length }
    expect(await run(second, first.files)).toBe('failed')
    expect(await jobOf(world, secondId)).toMatchObject({ failure: 'tree_not_empty' })
    expect(await jobOf(world, first.importId)).toMatchObject({ state: 'running' })
  })
})

describe('while an import runs', () => {
  it('refuses edits: TreeBusyError naming the import, and 409 import_in_progress', async () => {
    const world = await seedWorld(table)
    const { importId } = await uploaded(world, tiny)
    expect(await imports.start(world.tree.treeId, importId, new Date())).toBe('started')

    const write = records.write(world.tree.treeId, [
      { action: 'create', type: 'person', record: newPerson() },
    ])
    await expect(write).rejects.toBeInstanceOf(TreeBusyError)
    await expect(write).rejects.toMatchObject({ job: 'import' })
    const response = await callAs(app, world, 'editor', `/api/trees/${world.tree.treeId}/changes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        changes: [{ action: 'create', type: 'person', record: newPerson() }],
      }),
    })
    expect(response.status).toBe(409)
    expect(apiErrorSchema.parse(await response.json())).toEqual({ error: 'import_in_progress' })
  })

  it('allows edits again once a run is past the import timeout', async () => {
    const world = await seedWorld(table)
    const { importId } = await uploaded(world, tiny)
    const longAgo = new Date(Date.now() - (IMPORT_TIMEOUT_SECONDS + 1) * 1000)
    expect(await imports.start(world.tree.treeId, importId, longAgo)).toBe('started')

    const result = await records.write(world.tree.treeId, [
      { action: 'create', type: 'person', record: newPerson() },
    ])
    expect(result.treeVersion).toBe(1)
  })
})
