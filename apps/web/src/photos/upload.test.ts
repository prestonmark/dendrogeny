import { describe, expect, it } from 'vitest'
import { ApiError } from '../api.ts'
import { fakeApi, TOKEN, TREE } from '../testing/fake-api.ts'
import type { PreparedFile } from './prepare.ts'
import { uploadFile } from './upload.ts'

// Sending a prepared file straight to storage, then having it checked (ADR 0015).

const FILE = '33333333-3333-4333-8333-333333333333'
const link = (key: string) => ({ url: 'https://media.example.com/', fields: { key } })
const kept = { fileId: FILE, format: 'jpeg', size: 9 } as const

const PHOTO: PreparedFile = {
  ok: true,
  format: 'jpeg',
  width: 30,
  height: 20,
  versions: {
    original: new Blob(['123456789']),
    preview: new Blob(['12345']),
    small: new Blob(['123']),
  },
}

function uploadApi(overrides: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    startFileUpload: (_token, _tree, { format }) =>
      Promise.resolve({
        fileId: FILE,
        uploads: {
          original: link('original'),
          ...(format !== 'pdf' && { preview: link('preview'), small: link('small') }),
        },
        expiresAt: '2026-12-31T10:15:00.000Z',
      }),
    uploadToStorage: () => Promise.resolve(),
    checkFile: () => Promise.resolve(kept),
    ...overrides,
  })
}

describe('uploadFile', () => {
  it('sends every version of a photo with its own link, then has it checked', async () => {
    const api = uploadApi()
    expect(await uploadFile(api, TOKEN, TREE, PHOTO)).toEqual(kept)
    expect(api.startFileUpload).toHaveBeenCalledWith(TOKEN, TREE, {
      format: 'jpeg',
      sizes: { original: 9, preview: 5, small: 3 },
    })
    expect(api.uploadToStorage.mock.calls).toEqual([
      [link('original'), PHOTO.versions.original, undefined],
      [link('preview'), PHOTO.versions.preview, undefined],
      [link('small'), PHOTO.versions.small, undefined],
    ])
    expect(api.checkFile.mock.calls).toEqual([[TOKEN, TREE, FILE]])
  })

  it('sends a PDF alone', async () => {
    const api = uploadApi()
    const original = new Blob(['%PDF-'])
    await uploadFile(api, TOKEN, TREE, { ok: true, format: 'pdf', versions: { original } })
    expect(api.startFileUpload.mock.calls[0]?.[2]).toEqual({
      format: 'pdf',
      sizes: { original: 5 },
    })
    expect(api.uploadToStorage).toHaveBeenCalledTimes(1)
  })

  it('says how much of all its versions has been sent', async () => {
    const sent: number[] = []
    const api = uploadApi({
      uploadToStorage: (_link, file, onProgress) => {
        onProgress?.(0)
        onProgress?.(file.size)
        return Promise.resolve()
      },
    })
    await uploadFile(api, TOKEN, TREE, PHOTO, (fraction) => sent.push(fraction))
    // 9, 5 and 3 bytes of 17.
    expect(sent.at(-1)).toBe(1)
    expect(sent).toEqual([...sent].sort((a, b) => a - b))
    expect(sent.some((fraction) => fraction > 0 && fraction < 1)).toBe(true)
  })

  it("isn't checked when a version didn't arrive", async () => {
    const api = uploadApi({
      uploadToStorage: ({ fields }) =>
        fields.key === 'small' ? Promise.reject(new ApiError(400, 'no')) : Promise.resolve(),
    })
    await expect(uploadFile(api, TOKEN, TREE, PHOTO)).rejects.toMatchObject({ status: 400 })
    expect(api.checkFile).not.toHaveBeenCalled()
  })
})
