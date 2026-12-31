import { describe, expect, it } from 'vitest'
import {
  FILE_VERSION_LIMITS,
  MAX_FILE_LINKS,
  MAX_TREE_FILE_BYTES,
  checkedFileSchema,
  fileLinksRequestSchema,
  fileLinksResponseSchema,
  startFileUploadRequestSchema,
  startFileUploadResponseSchema,
} from './files.ts'

// Uploading and viewing files, as the API and the web app agree it (ADR 0015).

const FILE = '00000000-0000-7000-8000-000000000001'
const EXPIRES = '2027-01-02T10:15:00.000Z'
const link = { url: 'https://example-media.s3.us-east-2.amazonaws.com/', fields: { key: 'a' } }

const accepts = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success

describe('starting an upload', () => {
  const sizes = { original: 4_000_000, preview: 400_000, small: 30_000 }
  const allows = (value: unknown) => accepts(startFileUploadRequestSchema, value)

  it.each(['jpeg', 'png', 'webp'])('takes a %s with its two smaller versions', (format) => {
    expect(allows({ format, sizes })).toBe(true)
  })

  it('needs both smaller versions of a photo', () => {
    expect(allows({ format: 'jpeg', sizes: { original: 4, small: 3 } })).toBe(false)
    expect(allows({ format: 'jpeg', sizes: { original: 4, preview: 3 } })).toBe(false)
  })

  it('takes a PDF alone', () => {
    expect(allows({ format: 'pdf', sizes: { original: 4 } })).toBe(true)
    expect(allows({ format: 'pdf', sizes })).toBe(false)
  })

  it('refuses any other format', () => {
    expect(allows({ format: 'heic', sizes })).toBe(false)
  })

  it('limits each version to its own size', () => {
    expect(FILE_VERSION_LIMITS).toEqual({
      original: { bytes: 25_000_000 },
      preview: { bytes: 5_000_000, pixels: 2048 },
      small: { bytes: 500_000, pixels: 400 },
    })
    for (const version of ['original', 'preview', 'small'] as const) {
      const at = (size: number) => ({ format: 'jpeg', sizes: { ...sizes, [version]: size } })
      expect(allows(at(FILE_VERSION_LIMITS[version].bytes))).toBe(true)
      expect(allows(at(FILE_VERSION_LIMITS[version].bytes + 1))).toBe(false)
      expect(allows(at(0))).toBe(false)
    }
  })

  it('answers with a link for each version', () => {
    const uploads = { original: link, preview: link, small: link }
    const answer = { fileId: FILE, uploads, expiresAt: EXPIRES }
    expect(accepts(startFileUploadResponseSchema, answer)).toBe(true)
    expect(accepts(startFileUploadResponseSchema, { ...answer, uploads: { original: link } })).toBe(
      true,
    )
    expect(accepts(startFileUploadResponseSchema, { ...answer, uploads: {} })).toBe(false)
  })

  it('holds 5 GB a tree', () => {
    expect(MAX_TREE_FILE_BYTES).toBe(5_000_000_000)
  })
})

describe('a checked file', () => {
  it('is what a media record then names', () => {
    expect(accepts(checkedFileSchema, { fileId: FILE, format: 'webp', size: 4 })).toBe(true)
    expect(accepts(checkedFileSchema, { fileId: FILE, format: 'gif', size: 4 })).toBe(false)
  })
})

describe('asking for links to files', () => {
  const file = { fileId: FILE, version: 'small' }

  it('takes from 1 to 100 files', () => {
    expect(MAX_FILE_LINKS).toBe(100)
    const allows = (count: number) =>
      accepts(fileLinksRequestSchema, { files: Array.from({ length: count }, () => file) })
    expect([0, 1, 100, 101].map(allows)).toEqual([false, true, true, false])
  })

  it('takes only a known version of a file', () => {
    expect(accepts(fileLinksRequestSchema, { files: [{ ...file, version: 'huge' }] })).toBe(false)
    expect(accepts(fileLinksRequestSchema, { files: [{ ...file, fileId: '../a' }] })).toBe(false)
  })

  it('answers with an address for each, and when they all stop working', () => {
    const links = [{ ...file, url: `${link.url}trees/a/b/small?X-Amz-Signature=c` }]
    expect(accepts(fileLinksResponseSchema, { links, expiresAt: EXPIRES })).toBe(true)
    expect(accepts(fileLinksResponseSchema, { links: [], expiresAt: EXPIRES })).toBe(true)
  })
})
