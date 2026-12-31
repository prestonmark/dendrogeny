import { randomUUID } from 'node:crypto'
import {
  MAX_TREE_FILE_BYTES,
  apiErrorSchema,
  checkedFileSchema,
  fileLinksResponseSchema,
  startFileUploadResponseSchema,
  type FileVersion,
  type MediaFormat,
} from '@dendrogeny/domain'
import {
  EXIF_LOCATION,
  JPEG,
  JPEG_WITH_LOCATION,
  PDF,
  PNG,
  WEBP,
  ascii,
  join,
  pngChunk,
  pngWith,
} from '@dendrogeny/domain/made-up-files'
import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLocalApp, LOCAL_MEDIA_BUCKET, type LocalTable } from '../local/app.ts'
import type { LocalBucketFiles } from '../local/bucket.ts'
import { accessCases, type Caller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld, type TestWorld } from '../testing/dynamodb.ts'
import { addFile, expireFile, fileState, newPhoto } from '../testing/files.ts'

// Uploading, checking and viewing files (ADR 0015, #235), through links to the local stand-in for
// the media bucket, with each function's own role. Made-up pictures only (CLAUDE.md).

const DAY_MS = 24 * 60 * 60 * 1000
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000

const table = await createTestTable()
afterAll(() => table.drop())
beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const mediaFiles: LocalBucketFiles = new Map()
const app = createLocalApp(table, { mediaFiles })

type Versions = Partial<Record<FileVersion, Uint8Array>>
type Server = Pick<typeof app, 'request'>
const PHOTO: Versions = { original: JPEG, preview: WEBP, small: PNG }

const later = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms })

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body !== undefined && {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }),
})

const sizesOf = (versions: Versions) =>
  Object.fromEntries(Object.entries(versions).map(([version, bytes]) => [version, bytes.length]))

const start = (
  world: TestWorld,
  { caller = 'editor', format = 'jpeg', sizes = sizesOf(PHOTO) }: StartOptions = {},
) => callAs(app, world, caller, `/api/trees/${world.tree.treeId}/files`, post({ format, sizes }))

interface StartOptions {
  caller?: Caller
  format?: MediaFormat
  sizes?: Partial<Record<FileVersion, number>>
}

const check = (world: TestWorld, fileId: string, caller: Caller = 'editor', server: Server = app) =>
  callAs(server, world, caller, `/api/trees/${world.tree.treeId}/files/${fileId}/check`, post())

const linksTo = (
  world: TestWorld,
  files: { fileId: string; version: FileVersion }[],
  caller: Caller = 'viewer',
) => callAs(app, world, caller, `/api/trees/${world.tree.treeId}/file-links`, post({ files }))

async function started(world: TestWorld, options?: StartOptions) {
  const response = await start(world, options)
  expect(response.status).toBe(201)
  return startFileUploadResponseSchema.parse(await response.json())
}

/** Sends one version as the browser does: the link's fields first, then the file. No sign-in. */
function send(link: { url: string; fields: Record<string, string> }, bytes: Uint8Array) {
  const form = new FormData()
  for (const [name, value] of Object.entries(link.fields)) form.append(name, value)
  form.append('file', new Blob([new Uint8Array(bytes)]), 'mill.jpg')
  return app.request(link.url, { method: 'POST', body: form })
}

/** Starts an upload and sends every version, ready to be checked. */
async function uploaded(world: TestWorld, versions = PHOTO, format: MediaFormat = 'jpeg') {
  const { fileId, uploads } = await started(world, { format, sizes: sizesOf(versions) })
  for (const [version, bytes] of Object.entries(versions) as [FileVersion, Uint8Array][]) {
    const link = uploads[version]
    if (!link) throw new Error('An upload link is missing')
    expect((await send(link, bytes)).status).toBe(204)
  }
  return fileId
}

/** Uploads a file that passes its check. */
async function kept(world: TestWorld, versions = PHOTO, format: MediaFormat = 'jpeg') {
  const fileId = await uploaded(world, versions, format)
  const response = await check(world, fileId)
  expect(response.status).toBe(200)
  return checkedFileSchema.parse(await response.json())
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json())
}

async function linksOf(response: Response) {
  expect(response.status).toBe(200)
  return fileLinksResponseSchema.parse(await response.json())
}

/** The stored files with this ID, by key. */
const storedAs = (fileId: string) =>
  [...mediaFiles.keys()].filter((key) => key.includes(fileId)).sort()

const keyOf = (world: TestWorld, fileId: string, version: FileVersion) =>
  `trees/${world.tree.treeId}/${fileId}/${version}`

describe('POST /api/trees/:treeId/files', () => {
  it.each(accessCases('editor', 201))('gives a %s %i', async (caller, status) => {
    const world = await seedWorld(table)
    expect((await start(world, { caller })).status).toBe(status)
  })

  it('gives a link for each version of a photo, and one for a PDF', async () => {
    const world = await seedWorld(table)
    const photo = await started(world)
    expect(Object.keys(photo.uploads).sort()).toEqual(['original', 'preview', 'small'])
    expect(photo.uploads.small?.fields.key).toBe(
      `uploads/${world.tree.treeId}/${photo.fileId}/small`,
    )
    expect(Math.abs(Date.parse(photo.expiresAt) - Date.now() - FIFTEEN_MINUTES_MS)).toBeLessThan(
      5_000,
    )

    const pdf = await started(world, { format: 'pdf', sizes: { original: 10 } })
    expect(Object.keys(pdf.uploads)).toEqual(['original'])
    expect(pdf.fileId).not.toBe(photo.fileId)
  })

  it('gives newer files higher IDs, so they can be listed newest first', async () => {
    const world = await seedWorld(table)
    const first = await started(world)
    later(5)
    const second = await started(world)
    expect(second.fileId > first.fileId).toBe(true)
  })

  it('refuses a file larger than 25 MB before it is sent', async () => {
    const world = await seedWorld(table)
    const response = await start(world, { sizes: { ...sizesOf(PHOTO), original: 25_000_001 } })
    expect(await errorOf(response, 400)).toMatchObject({
      error: 'invalid_request',
      issues: [{ path: ['sizes', 'original'], code: 'too_big' }],
    })
  })

  it('refuses a file larger than was stated', async () => {
    const world = await seedWorld(table)
    const { uploads } = await started(world, { sizes: { original: 10, preview: 10, small: 10 } })
    const response = await send(uploads.original, JPEG)
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('EntityTooLarge')
  })

  it('refuses a file sent after 15 minutes', async () => {
    const world = await seedWorld(table)
    const { fileId, uploads } = await started(world)
    later(FIFTEEN_MINUTES_MS + 1_000)
    expect((await send(uploads.original, JPEG)).status).toBe(403)
    expect(storedAs(fileId)).toEqual([])
  })
})

describe('the 5 GB a tree may hold', () => {
  const half = MAX_TREE_FILE_BYTES / 2

  it('counts every version of every file, and refuses one that would pass it', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    await addFile(table, treeId, { ...newPhoto(), total: half })
    await addFile(table, treeId, { ...newPhoto(), total: half - 100 })
    const sizes = { original: 60, preview: 30, small: 10 }

    expect((await start(world, { sizes })).status).toBe(201)
    const refused = await start(world, { sizes: { ...sizes, small: 11 } })
    expect((await errorOf(refused, 409)).error).toBe('storage_full')
  })

  it("leaves out files that have gone, and other trees' files", async () => {
    const world = await seedWorld(table)
    const full = { ...newPhoto(), total: MAX_TREE_FILE_BYTES }
    await addFile(table, world.tree.treeId, full, -60)
    await addFile(table, world.otherTree.treeId, full)
    expect((await start(world)).status).toBe(201)
  })

  it('counts what a checked file takes up with its smaller versions', async () => {
    const world = await seedWorld(table)
    await kept(world)
    const total = JPEG.length + WEBP.length + PNG.length
    const { treeId } = world.tree
    await addFile(table, treeId, { ...newPhoto(), total: MAX_TREE_FILE_BYTES - total - 60 })
    const sizes = { original: 30, preview: 20, small: 10 }
    expect((await start(world, { sizes })).status).toBe(201)
    expect((await start(world, { sizes: { ...sizes, small: 11 } })).status).toBe(409)
  })
})

describe('POST /api/trees/:treeId/files/:fileId/check', () => {
  it.each(accessCases('editor'))('gives a %s %i', async (caller, status) => {
    const world = await seedWorld(table)
    const fileId = await uploaded(world)
    expect((await check(world, fileId, caller)).status).toBe(status)
  })

  it('keeps a good photo for a day, and deletes what was uploaded', async () => {
    const world = await seedWorld(table)
    const file = await kept(world)

    expect(file).toEqual({ fileId: file.fileId, format: 'jpeg', size: JPEG.length })
    expect(storedAs(file.fileId)).toEqual(
      (['original', 'preview', 'small'] as const).map((version) =>
        keyOf(world, file.fileId, version),
      ),
    )
    expect(mediaFiles.get(keyOf(world, file.fileId, 'original'))).toMatchObject({
      bytes: JPEG,
      contentType: 'image/jpeg',
    })
    expect(mediaFiles.get(keyOf(world, file.fileId, 'preview'))).toMatchObject({
      bytes: WEBP,
      contentType: 'image/webp',
    })
    expect(await fileState(table, world.tree.treeId, file.fileId)).toMatchObject({
      exists: true,
      days: 1,
    })
  })

  it('keeps a PDF', async () => {
    const world = await seedWorld(table)
    const file = await kept(world, { original: PDF }, 'pdf')
    expect(file).toMatchObject({ format: 'pdf', size: PDF.length })
    expect(storedAs(file.fileId)).toEqual([keyOf(world, file.fileId, 'original')])
  })

  it('goes by what the file holds, not what it was said to be', async () => {
    const world = await seedWorld(table)
    expect((await kept(world, { ...PHOTO, original: PNG }, 'jpeg')).format).toBe('png')
  })

  it('lets a change add the photo to the tree, which keeps the file', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const photo = newPhoto({ ...(await kept(world)), width: 3, height: 2 })
    const response = await callAs(
      app,
      world,
      'editor',
      `/api/trees/${treeId}/changes`,
      post({ changes: [{ action: 'create', type: 'media', record: photo }] }),
    )
    expect(response.status).toBe(200)
    expect((await fileState(table, treeId, photo.fileId)).days).toBeUndefined()
  })

  it.each([
    ['a location in the photo', { ...PHOTO, original: JPEG_WITH_LOCATION }],
    [
      'a location in a smaller version',
      { ...PHOTO, small: pngWith(pngChunk('eXIf', EXIF_LOCATION)) },
    ],
    ['a motion clip after the photo', { ...PHOTO, original: join(JPEG, ascii('ftypmp42')) }],
  ])('refuses and deletes %s', async (_, versions) => {
    const world = await seedWorld(table)
    const fileId = await uploaded(world, versions)
    expect(await errorOf(await check(world, fileId), 422)).toMatchObject({
      error: 'file_refused',
      reason: 'hidden_details',
    })
    expect(storedAs(fileId)).toEqual([])
    expect(await fileState(table, world.tree.treeId, fileId)).toEqual({ exists: false })
  })

  it.each([
    ['a web page called a photo', { ...PHOTO, original: ascii('<!doctype html><p>Hello') }],
    ['a photo cut short', { ...PHOTO, original: JPEG.subarray(0, -10) }],
    ['a PDF as a smaller version', { ...PHOTO, preview: PDF }],
  ])('refuses and deletes %s', async (_, versions) => {
    const world = await seedWorld(table)
    const fileId = await uploaded(world, versions)
    expect(await errorOf(await check(world, fileId), 422)).toMatchObject({
      error: 'file_refused',
      reason: 'not_supported',
    })
    expect(storedAs(fileId)).toEqual([])
  })

  it('refuses a small version with too many pixels', async () => {
    const world = await seedWorld(table)
    // The same picture, but said to be 401 pixels wide.
    const at = JPEG.findIndex((byte, index) => byte === 0xff && JPEG[index + 1] === 0xc0)
    const wide = JPEG.with(at + 7, 0x01).with(at + 8, 0x91)
    const fileId = await uploaded(world, { ...PHOTO, preview: wide, small: wide })
    expect(await errorOf(await check(world, fileId), 422)).toMatchObject({ reason: 'too_large' })
  })

  it('says when nothing, or not everything, was uploaded', async () => {
    const world = await seedWorld(table)
    const { fileId, uploads } = await started(world)
    expect((await errorOf(await check(world, fileId), 409)).error).toBe('not_uploaded')
    await send(uploads.original, JPEG)
    expect((await errorOf(await check(world, fileId), 409)).error).toBe('not_uploaded')
    // What did arrive is left, as the rest may be on its way.
    expect(storedAs(fileId)).toHaveLength(1)
  })

  it("can't reach a file uploaded to another tree", async () => {
    const world = await seedWorld(table)
    const fileId = await uploaded(world)
    const path = `/api/trees/${world.otherTree.treeId}/files/${fileId}/check`
    const response = await callAs(app, world, 'otherTreeMember', path, post())
    expect((await errorOf(response, 409)).error).toBe('not_uploaded')
    expect(storedAs(fileId)).toHaveLength(3)
  })

  it('refuses an ID that is not one', async () => {
    const world = await seedWorld(table)
    expect((await errorOf(await check(world, 'original'), 400)).error).toBe('invalid_request')
  })

  it('answers the same again, and never replaces a file once kept', async () => {
    const world = await seedWorld(table)
    const { fileId, uploads } = await started(world)
    for (const version of ['original', 'preview', 'small'] as const) {
      await send(uploads[version] ?? uploads.original, PHOTO[version] ?? JPEG)
    }
    const first: unknown = await (await check(world, fileId)).json()

    // The links still work for a few minutes, but what they bring is no longer looked at.
    await send(uploads.original, JPEG.with(JPEG.length - 5, 1))
    const again = await check(world, fileId)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect(mediaFiles.get(keyOf(world, fileId, 'original'))?.bytes).toEqual(JPEG)
  })

  it('leaves nothing usable or lost when it stops half way, and can be tried again', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const fileId = await uploaded(world)
    const broken = createLocalApp(failingOn('/small'), { mediaFiles })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await check(world, fileId, 'editor', broken)).status).toBe(500)

    // The table already says these files go in a day, so none is left behind.
    expect(await fileState(table, treeId, fileId)).toMatchObject({ exists: true, days: 1 })
    const { links } = await linksOf(await linksTo(world, [{ fileId, version: 'original' }]))
    expect(links).toEqual([])
    expect((await check(world, fileId)).status).toBe(200)
  })

  it('keeps nothing usable when the tree is cleared while it is storing the file (#236)', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const fileId = await uploaded(world)
    // The clear deletes the file's item, and the history function whatever is stored by then.
    const cleared = createLocalApp(
      onKeeping('/small', () => expireFile(table, treeId, fileId)),
      { mediaFiles },
    )
    const response = await check(world, fileId, 'editor', cleared)
    expect((await errorOf(response, 409)).error).toBe('not_uploaded')

    // An item again, so that what was stored since goes too, but nothing can use it.
    expect(await fileState(table, treeId, fileId)).toMatchObject({ exists: true, days: 1 })
    const { links } = await linksOf(await linksTo(world, [{ fileId, version: 'original' }]))
    expect(links).toEqual([])
  })

  it('logs IDs, sizes and formats only', async () => {
    const world = await seedWorld(table)
    const { treeId } = world.tree
    const { fileId } = await kept(world)
    const refused = await uploaded(world, { ...PHOTO, original: JPEG_WITH_LOCATION })
    await check(world, refused)

    const logged = vi
      .mocked(console.info)
      .mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
    expect(logged).toEqual([
      {
        level: 'info',
        event: 'file_kept',
        treeId,
        fileId,
        format: 'jpeg',
        size: JPEG.length,
        total: JPEG.length + WEBP.length + PNG.length,
        durationMs: expect.any(Number) as number,
      },
      {
        level: 'info',
        event: 'file_refused',
        treeId,
        fileId: refused,
        version: 'original',
        reason: 'hidden_details',
        size: JPEG_WITH_LOCATION.length,
      },
    ])
  })
})

/** The table, with a bucket that fails to keep files whose key ends this way. */
const failingOn = (end: string) => onKeeping(end, () => Promise.reject(new Error('Busy')))

/** The table, with a bucket that does something before keeping files whose key ends this way. */
function onKeeping(end: string, act: () => Promise<void>): LocalTable {
  return {
    ...table,
    s3AsRole: (client, role): S3Client => {
      const allowed = table.s3AsRole(client, role)
      const send = async (command: Parameters<S3Client['send']>[0]) => {
        if (command instanceof PutObjectCommand && command.input.Key?.endsWith(end)) await act()
        return allowed.send(command)
      }
      return new Proxy(allowed, {
        get: (target, key, receiver): unknown =>
          key === 'send' ? send : Reflect.get(target, key, receiver),
      })
    },
  }
}

describe('POST /api/trees/:treeId/file-links', () => {
  it.each(accessCases('viewer'))('gives a %s %i', async (caller, status) => {
    const world = await seedWorld(table)
    const wanted = [{ fileId: randomUUID(), version: 'small' as const }]
    expect((await linksTo(world, wanted, caller)).status).toBe(status)
  })

  it('gives links that show the files, which no browser keeps', async () => {
    const world = await seedWorld(table)
    const { fileId } = await kept(world)
    const pdf = await kept(world, { original: PDF }, 'pdf')
    const wanted = [
      { fileId, version: 'small' as const },
      { fileId: pdf.fileId, version: 'original' as const },
      { fileId, version: 'original' as const },
    ]
    const { links, expiresAt } = await linksOf(await linksTo(world, wanted))

    expect(
      links.map(({ url, ...file }) => (expect(url).toContain(LOCAL_MEDIA_BUCKET), file)),
    ).toEqual(wanted)
    expect(Math.abs(Date.parse(expiresAt) - Date.now() - FIFTEEN_MINUTES_MS)).toBeLessThan(5_000)
    const shown = await Promise.all(links.map(async ({ url }) => app.request(url)))
    expect(shown.map((response) => response.headers.get('content-type'))).toEqual([
      'image/png',
      'application/pdf',
      'image/jpeg',
    ])
    expect(shown.map((response) => response.headers.get('cache-control'))).toEqual([
      'no-store',
      'no-store',
      'no-store',
    ])
    expect(new Uint8Array(await (shown[0]?.arrayBuffer() ?? new ArrayBuffer()))).toEqual(PNG)
  })

  it('stops working after 15 minutes', async () => {
    const world = await seedWorld(table)
    const { fileId } = await kept(world)
    const { links } = await linksOf(await linksTo(world, [{ fileId, version: 'small' }]))
    const url = links[0]?.url ?? ''
    expect((await app.request(url)).status).toBe(200)
    later(FIFTEEN_MINUTES_MS + 1_000)
    expect((await app.request(url)).status).toBe(403)
  })

  it("leaves out another tree's file, and can't be changed to reach one", async () => {
    const world = await seedWorld(table)
    const mine = await kept(world)
    const wanted = [{ fileId: mine.fileId, version: 'small' as const }]
    const { otherTree } = world
    const response = await callAs(
      app,
      world,
      'otherTreeMember',
      `/api/trees/${otherTree.treeId}/file-links`,
      post({ files: wanted }),
    )
    expect((await linksOf(response)).links).toEqual([])

    const { links } = await linksOf(await linksTo(world, wanted))
    const changed = links[0]?.url.replace(world.tree.treeId, otherTree.treeId) ?? ''
    expect((await app.request(changed)).status).toBe(403)
  })

  it('leaves out files that were never checked, or have gone', async () => {
    const world = await seedWorld(table)
    const unchecked = await uploaded(world)
    const { fileId } = await kept(world)
    const wanted = [unchecked, fileId, randomUUID()].map((id) => ({
      fileId: id,
      version: 'original' as const,
    }))
    const { links } = await linksOf(await linksTo(world, wanted))
    expect(links.map((link) => link.fileId)).toEqual([fileId])

    later(DAY_MS + 60_000)
    expect((await linksOf(await linksTo(world, wanted))).links).toEqual([])
  })

  it('takes up to 100 files, which may be the same one twice', async () => {
    const world = await seedWorld(table)
    const { fileId } = await kept(world)
    const wanted = (count: number) =>
      Array.from({ length: count }, () => ({ fileId, version: 'small' as const }))
    expect((await linksOf(await linksTo(world, wanted(100)))).links).toHaveLength(100)
    expect((await errorOf(await linksTo(world, wanted(101)), 400)).error).toBe('invalid_request')
  })
})
