import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'

/** A file as the bucket keeps it: its bytes, and the headers it's served with. */
export interface LocalBucketFile {
  bytes: Uint8Array
  contentType?: string | undefined
  contentEncoding?: string | undefined
  contentDisposition?: string | undefined
}

/** What a bucket holds, by key, in memory: there is no local S3. */
export type LocalBucketFiles = Map<string, LocalBucketFile>

/** Runs one command on the files, as S3 would. */
function run(files: LocalBucketFiles, command: object): unknown {
  if (command instanceof PutObjectCommand) {
    const { Key = '', Body, ContentType, ContentEncoding, ContentDisposition } = command.input
    if (!(Body instanceof Uint8Array)) throw new Error('The local bucket keeps only bytes')
    files.set(Key, {
      bytes: Body,
      contentType: ContentType,
      contentEncoding: ContentEncoding,
      contentDisposition: ContentDisposition,
    })
    return {}
  }
  if (command instanceof GetObjectCommand) {
    const file = files.get(command.input.Key ?? '')
    if (!file) {
      const error = new Error('The specified key does not exist.')
      error.name = 'NoSuchKey'
      throw error
    }
    return {
      Body: { transformToByteArray: () => Promise.resolve(file.bytes) },
      ContentType: file.contentType,
      ContentEncoding: file.contentEncoding,
      ContentDisposition: file.contentDisposition,
    }
  }
  if (command instanceof DeleteObjectCommand) {
    files.delete(command.input.Key ?? '')
    return {}
  }
  throw new Error(`The local bucket doesn't stand in for ${command.constructor.name}`)
}

/**
 * TEST ONLY. An S3 client whose commands act on files kept in memory, so the local server and
 * the tests run the app's own storage code. Links are still signed by the client given, and
 * nothing is sent anywhere.
 */
export function localBucketClient(signer: S3Client, files: LocalBucketFiles): S3Client {
  const send = (command: object) =>
    new Promise((resolve) => {
      resolve(run(files, command))
    })
  return new Proxy(signer, {
    get: (target, key, receiver): unknown =>
      key === 'send' ? send : Reflect.get(target, key, receiver),
  })
}
