import type { CheckedFileDetails } from '@dendrogeny/domain'
import type { Api } from '../api.ts'
import type { PreparedFile } from './prepare.ts'

/**
 * Sends a prepared photo or PDF straight to storage, then has the API check and keep it. What it
 * gives goes in the media record, which must be saved within a day (ADR 0015).
 */
export async function uploadFile(
  api: Pick<Api, 'startFileUpload' | 'uploadToStorage' | 'checkFile'>,
  accessToken: string,
  treeId: string,
  { format, versions: { original, preview, small } }: PreparedFile,
  /** Told how much of all its versions has been sent, from 0 to 1. */
  onProgress?: (fraction: number) => void,
): Promise<CheckedFileDetails> {
  const { fileId, uploads } = await api.startFileUpload(accessToken, treeId, {
    format,
    sizes: {
      original: original.size,
      ...(preview && { preview: preview.size }),
      ...(small && { small: small.size }),
    },
  })
  const total = original.size + (preview?.size ?? 0) + (small?.size ?? 0)
  const sent = new Map<Blob, number>()
  const send = (upload: typeof uploads.preview, version: Blob | undefined) =>
    upload && version
      ? api.uploadToStorage(
          upload,
          version,
          onProgress &&
            ((bytes) => {
              sent.set(version, bytes)
              onProgress([...sent.values()].reduce((sum, each) => sum + each, 0) / total)
            }),
        )
      : undefined
  await Promise.all([
    send(uploads.original, original),
    send(uploads.preview, preview),
    send(uploads.small, small),
  ])
  return api.checkFile(accessToken, treeId, fileId)
}
