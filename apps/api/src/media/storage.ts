import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { FileVersion, ImportUpload, MediaFormat } from '@dendrogeny/domain'
import { createS3UploadSigner } from '../imports/uploads.ts'

/** One version of a tree's photo or PDF. */
export interface StoredVersion {
  treeId: string
  fileId: string
  version: FileVersion
}

/**
 * The media bucket (ADR 0015): `uploads/` holds what arrived and hasn't been checked, for a day
 * at most, and `trees/` what passed its check. Keys hold only IDs.
 */
export interface MediaStorage {
  /** A presigned POST for this version alone, from 1 byte to `maxBytes`. */
  signUpload(
    version: StoredVersion,
    maxBytes: number,
    expiresInSeconds: number,
  ): Promise<ImportUpload>
  /** What was uploaded, or undefined if nothing was. */
  readUpload(version: StoredVersion): Promise<Uint8Array | undefined>
  deleteUpload(version: StoredVersion): Promise<void>
  /** Keeps a version that passed its check. */
  keep(version: StoredVersion, format: MediaFormat, bytes: Uint8Array): Promise<void>
  /** A GET link to a kept version alone, which asks browsers not to keep it. */
  signView(version: StoredVersion, expiresInSeconds: number): Promise<string>
}

const CONTENT_TYPES: Record<MediaFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
}

const pathOf = ({ treeId, fileId, version }: StoredVersion) => `${treeId}/${fileId}/${version}`
const uploadKey = (version: StoredVersion) => `uploads/${pathOf(version)}`
const keptKey = (version: StoredVersion) => `trees/${pathOf(version)}`

/** S3 answers AccessDenied for a missing file, as the function may not list the bucket's files. */
const MISSING = new Set(['AccessDenied', 'NoSuchKey'])

export function createS3MediaStorage({
  client,
  bucket,
}: {
  client: S3Client
  bucket: string
}): MediaStorage {
  const signer = createS3UploadSigner({ client, bucket })
  return {
    signUpload: (version, maxBytes, expiresInSeconds) =>
      signer.signImportUpload({ key: uploadKey(version), maxBytes, expiresInSeconds }),

    async readUpload(version) {
      try {
        const { Body } = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: uploadKey(version) }),
        )
        return await Body?.transformToByteArray()
      } catch (error) {
        if (error instanceof Error && MISSING.has(error.name)) return undefined
        throw error
      }
    },

    async deleteUpload(version) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: uploadKey(version) }))
    },

    async keep(version, format, bytes) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: keptKey(version),
          Body: bytes,
          ContentType: CONTENT_TYPES[format],
        }),
      )
    },

    signView: (version, expiresInSeconds) =>
      getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: keptKey(version),
          ResponseCacheControl: 'no-store',
        }),
        { expiresIn: expiresInSeconds },
      ),
  }
}
