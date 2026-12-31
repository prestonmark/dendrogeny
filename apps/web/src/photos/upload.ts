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
): Promise<CheckedFileDetails> {
  const { fileId, uploads } = await api.startFileUpload(accessToken, treeId, {
    format,
    sizes: {
      original: original.size,
      ...(preview && { preview: preview.size }),
      ...(small && { small: small.size }),
    },
  })
  const send = (upload: typeof uploads.preview, version: Blob | undefined) =>
    upload && version ? api.uploadToStorage(upload, version) : undefined
  await Promise.all([
    send(uploads.original, original),
    send(uploads.preview, preview),
    send(uploads.small, small),
  ])
  return api.checkFile(accessToken, treeId, fileId)
}
