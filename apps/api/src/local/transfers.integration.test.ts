import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  exportResponseSchema,
  treeGraphSchema,
  importJobSchema,
  startImportResponseSchema,
  type ImportUpload,
} from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { UPLOAD_LINK_SECONDS } from '../imports/state.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { importSampleFamily } from '../testing/sample.ts'
import { createLocalApp, LOCAL_TRANSFERS_BUCKET, type LocalTable } from './app.ts'
import type { LocalBucketFiles } from './bucket.ts'

// The local server stands in for the transfers bucket, so the web app's real upload and
// download code runs end to end (#82): links are signed as for S3 but name the local server,
// which checks them as S3 would, runs the import when a file arrives, and serves exports.

const TRANSFERS_URL = 'http://127.0.0.1:4174'

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.useRealTimers()
})

const transferFiles: LocalBucketFiles = new Map()
const app = createLocalApp(table, { transfersUrl: TRANSFERS_URL, transferFiles })

const sample = new Uint8Array(
  await readFile(
    new URL('../../../../fixtures/synthetic/sample-family-5.5.1.ged', import.meta.url),
  ),
)

const importsPath = (world: TestWorld) => `/api/trees/${world.tree.treeId}/imports`

async function startImport(world: TestWorld, size = sample.length) {
  const response = await callAs(app, world, 'owner', importsPath(world), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size }),
  })
  expect(response.status).toBe(201)
  return startImportResponseSchema.parse(await response.json())
}

async function jobOf(world: TestWorld, importId: string) {
  const response = await callAs(app, world, 'owner', `${importsPath(world)}/${importId}`)
  expect(response.status).toBe(200)
  return importJobSchema.parse(await response.json())
}

/** Posts the file as the browser does: the link's fields first, then the file. No sign-in. */
function upload(
  link: ImportUpload,
  { fields = link.fields, file = sample, origin }: UploadOptions = {},
) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  form.append('file', new Blob([file]), 'family.ged')
  const headers = new Headers()
  if (origin !== undefined) headers.set('origin', origin)
  return app.request(link.url, { method: 'POST', body: form, headers })
}

async function exported(world: TestWorld) {
  const response = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/exports`, {
    method: 'POST',
  })
  expect(response.status).toBe(200)
  return exportResponseSchema.parse(await response.json())
}

interface UploadOptions {
  fields?: Record<string, string>
  file?: Uint8Array
  origin?: string
}

const withoutField = (fields: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name))

/** The upload's policy, re-encoded with a change but the original signature. */
function forgedPolicy(fields: Record<string, string>, change: (policy: Policy) => Policy) {
  const policy = JSON.parse(Buffer.from(fields.Policy ?? '', 'base64').toString('utf8')) as Policy
  return { ...fields, Policy: Buffer.from(JSON.stringify(change(policy))).toString('base64') }
}

interface Policy {
  expiration: string
  conditions: unknown[]
}

describe('local upload links', () => {
  it('name the local server, which stands in for the bucket', async () => {
    const world = await seedWorld(table)
    const { upload: link } = await startImport(world)
    expect(link.url).toBe(`${TRANSFERS_URL}/${LOCAL_TRANSFERS_BUCKET}`)
  })

  it("run the import when the file arrives, as the bucket's event does", async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world)

    const response = await upload(link)
    // S3's answer to a presigned POST without success_action_status.
    expect(response.status).toBe(204)

    // The import ran within the upload's request, so the job is done when the answer comes.
    expect(await jobOf(world, importId)).toMatchObject({
      state: 'done',
      report: { counts: { people: 40, families: 15, sources: 3 } },
    })

    const graph = await callAs(app, world, 'viewer', `/api/trees/${world.tree.treeId}/graph`)
    const { people, families } = treeGraphSchema.parse(await graph.json())
    expect(people).toHaveLength(40)
    expect(families).toHaveLength(15)
  })

  it('refuse a file larger than the import said it would be', async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world, 100)
    expect((await upload(link)).status).toBe(400)
    expect((await jobOf(world, importId)).state).toBe('waiting')
  })

  it('refuse an empty file', async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world)
    expect((await upload(link, { file: new Uint8Array() })).status).toBe(400)
    expect((await jobOf(world, importId)).state).toBe('waiting')
  })

  it('refuse a file for another key than the one signed', async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world)
    const fields = { ...link.fields, key: `imports/${world.tree.treeId}/${randomUUID()}` }
    expect((await upload(link, { fields })).status).toBe(403)
    expect((await jobOf(world, importId)).state).toBe('waiting')
  })

  it('refuse a policy changed after it was signed', async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world, 100)
    const fields = forgedPolicy(link.fields, (policy) => ({
      ...policy,
      conditions: policy.conditions.map((condition) =>
        Array.isArray(condition) && condition[0] === 'content-length-range'
          ? ['content-length-range', 1, 10_000_000]
          : condition,
      ),
    }))
    expect((await upload(link, { fields })).status).toBe(403)
    expect((await jobOf(world, importId)).state).toBe('waiting')
  })

  it.each(['Policy', 'X-Amz-Signature', 'key'])(
    'refuse a form without its %s field',
    async (name) => {
      const world = await seedWorld(table)
      const { importId, upload: link } = await startImport(world)
      const response = await upload(link, { fields: withoutField(link.fields, name) })
      expect([400, 403]).toContain(response.status)
      expect((await jobOf(world, importId)).state).toBe('waiting')
    },
  )

  it('refuse a link that has expired', async () => {
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (UPLOAD_LINK_SECONDS + 1) * 1000 })
    expect((await upload(link)).status).toBe(403)
    vi.useRealTimers()
    expect((await jobOf(world, importId)).state).toBe('waiting')
  })

  it('answer a page on another local port, as the bucket answers the site', async () => {
    const world = await seedWorld(table)
    const { upload: link } = await startImport(world)
    const response = await upload(link, { origin: 'http://localhost:5173' })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })

  it("don't answer a page on another machine", async () => {
    const world = await seedWorld(table)
    const { upload: link } = await startImport(world)
    const response = await upload(link, { origin: 'https://example.com' })
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('local download links', () => {
  it('download the export as an attachment named after the tree', async () => {
    const world = await seedWorld(table)
    await importSampleFamily(table, world.tree.treeId)
    const { url, exportId, fileName } = await exported(world)
    expect(url.startsWith(`${TRANSFERS_URL}/${LOCAL_TRANSFERS_BUCKET}/exports/`)).toBe(true)
    expect(new URL(url).pathname).toBe(
      `/${LOCAL_TRANSFERS_BUCKET}/exports/${world.tree.treeId}/${exportId}.ged`,
    )

    // A download is a plain GET: no sign-in, as with a presigned S3 link.
    const response = await app.request(url)
    expect(response.status).toBe(200)
    const disposition = response.headers.get('content-disposition') ?? ''
    expect(disposition).toMatch(/^attachment;/)
    expect(disposition).toContain(fileName)
    const text = await response.text()
    expect(text.startsWith('0 HEAD')).toBe(true)
    expect(text).toContain('1 GEDC')
  })

  it('refuse a link changed to name another export', async () => {
    const world = await seedWorld(table)
    const first = await exported(world)
    const second = await exported(world)
    const changed = first.url.replace(first.exportId, second.exportId)
    expect((await app.request(changed)).status).toBe(403)
  })

  it('refuse a link that has expired', async () => {
    const world = await seedWorld(table)
    const { url } = await exported(world)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 901 * 1000 })
    expect((await app.request(url)).status).toBe(403)
  })

  it("answer 403 for a signed link to a file that isn't there, as S3 does", async () => {
    const world = await seedWorld(table)
    const { url } = await exported(world)
    // Another server, with its own exports, checks the same signature but has no file.
    const other = createLocalApp(table, { transfersUrl: TRANSFERS_URL, transferFiles: new Map() })
    expect((await other.request(url)).status).toBe(403)
  })
})

// Each function reaches the bucket through its own role, so a permission missing from
// infra/modules fails here rather than in AWS (#230, #234).
describe("the local bucket and the functions' roles", () => {
  /** The table, with the bucket reached by another role than the one asked for. */
  const withRole = (role: 'clear', instead: 'api' | 'import'): LocalTable => ({
    ...table,
    s3AsRole: (client, asked) => table.s3AsRole(client, asked === instead ? role : asked),
  })

  it("refuses links to what the API's own role can't reach", async () => {
    const world = await seedWorld(table)
    const { url } = await exported(world)
    const { upload: link } = await startImport(world)
    // The clear function's role reaches no bucket. S3 checks a link's signer when it's used.
    const refusing = createLocalApp(withRole('clear', 'api'), {
      transfersUrl: TRANSFERS_URL,
      transferFiles,
    })
    expect((await refusing.request(url)).status).toBe(403)
    const form = new FormData()
    for (const [name, value] of Object.entries(link.fields)) form.append(name, value)
    form.append('file', new Blob([sample]), 'family.ged')
    expect((await refusing.request(link.url, { method: 'POST', body: form })).status).toBe(403)
  })

  it("fails an import whose function can't read the upload", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const world = await seedWorld(table)
    const { importId, upload: link } = await startImport(world)
    const refusing = createLocalApp(withRole('clear', 'import'), { transfersUrl: TRANSFERS_URL })
    const form = new FormData()
    for (const [name, value] of Object.entries(link.fields)) form.append(name, value)
    form.append('file', new Blob([sample]), 'family.ged')
    await refusing.request(link.url, { method: 'POST', body: form })
    expect(await jobOf(world, importId)).toMatchObject({ state: 'failed' })
  })
})
