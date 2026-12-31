import { createHmac, timingSafeEqual } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { Hono, type Context } from 'hono'
import { uploadsFromEvent } from '../imports/event.ts'
import type { ImportDependencies } from '../imports/run.ts'
import { runImport } from '../imports/run.ts'
import { decodeUploadPolicy } from '../imports/uploads.ts'
import type { LocalBucketFiles } from './bucket.ts'
import { isLoopbackOrigin } from './config.ts'

/**
 * TEST ONLY. The local server's stand-in for a bucket (#82), so the web app's real upload and
 * download code runs against it. Links are signed as for S3 with the local server's fake
 * credentials, and checked here as S3 checks them: a presigned POST's policy, signature, expiry,
 * key and size, and a presigned GET's signature and expiry. Each then runs as whoever signed it,
 * who must be allowed to do what the link does.
 */
export interface LocalBucketOptions {
  /** The API's client, which signed the links with the local server's fake credentials. */
  s3: S3Client
  bucket: string
  /** The local server's fake secret key, to check presigned POST signatures. */
  secretAccessKey: string
  /** Runs once a file has arrived, as a bucket's event starts a function. */
  onUpload?: (key: string, size: number) => Promise<void>
}

export interface LocalTransfersOptions extends Omit<LocalBucketOptions, 'onUpload'> {
  /** What the bucket holds. */
  files: LocalBucketFiles
  /** What the import function runs with. */
  importer: ImportDependencies
}

/** Form fields S3 never checks against the policy. */
const UNCHECKED_FIELDS = new Set(['file', 'policy', 'x-amz-signature'])

/** An error as S3 answers it, with nothing from the request in it. */
function s3Error(c: Context, status: 400 | 403 | 404, code: string) {
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code></Error>`,
    status,
    {
      'content-type': 'application/xml',
    },
  )
}

const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** AWS Signature Version 4 of a POST policy, as S3 computes it. */
function policySignature(policy: string, credential: string, secretAccessKey: string) {
  const [, day = '', region = '', service = '', terminal = ''] = credential.split('/')
  let key = hmac(`AWS4${secretAccessKey}`, day)
  for (const part of [region, service, terminal]) key = hmac(key, part)
  return createHmac('sha256', key).update(policy).digest('hex')
}

type PolicyCheck = { ok: true; maxBytes: number; minBytes: number } | { ok: false }

/** Whether every field is allowed by the policy and every condition is met, except size. */
function checkPolicy(
  fields: Map<string, string>,
  conditions: ReturnType<typeof decodeUploadPolicy>['conditions'],
  bucket: string,
): PolicyCheck {
  const value = (name: string) => (name === 'bucket' ? bucket : fields.get(name.toLowerCase()))
  const covered = new Set<string>()
  let minBytes = 0
  let maxBytes = Number.POSITIVE_INFINITY
  for (const condition of conditions) {
    if (!Array.isArray(condition)) {
      for (const [name, expected] of Object.entries(condition)) {
        covered.add(name.toLowerCase())
        if (value(name) !== expected) return { ok: false }
      }
      continue
    }
    const [operator, first, second] = condition
    if (operator === 'content-length-range') {
      if (typeof first !== 'number' || typeof second !== 'number') return { ok: false }
      minBytes = first
      maxBytes = second
    } else if (operator === 'eq' || operator === 'starts-with') {
      if (typeof first !== 'string' || typeof second !== 'string') return { ok: false }
      const name = first.replace(/^\$/, '')
      covered.add(name.toLowerCase())
      const actual = value(name)
      if (actual === undefined) return { ok: false }
      if (operator === 'eq' ? actual !== second : !actual.startsWith(second)) return { ok: false }
    } else {
      return { ok: false }
    }
  }
  for (const name of fields.keys()) {
    if (!UNCHECKED_FIELDS.has(name) && !name.startsWith('x-ignore-') && !covered.has(name)) {
      return { ok: false }
    }
  }
  return { ok: true, minBytes, maxBytes }
}

/** The time in a SigV4 date such as 20261226T160102Z, in milliseconds. */
function amzDate(text: string | undefined): number {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(text ?? '')
  if (!match) return Number.NaN
  const [, year, month, day, hour, minute, second] = match.map(Number)
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day, hour, minute, second)
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : undefined)

/** Whether whoever signed a link isn't allowed to do what it does. */
const isDenied = (error: unknown) => errorName(error) === 'AccessDenied'

/** The media bucket's routes (ADR 0015), which keep what arrives. */
export const localMediaRoutes = (options: LocalBucketOptions) => localBucketRoutes(options)

/**
 * The transfers bucket's routes. An upload runs the import within the request, as the bucket's
 * event starts the import function.
 */
export function localTransferRoutes({ files, importer, ...options }: LocalTransfersOptions) {
  return localBucketRoutes({
    ...options,
    onUpload: async (key, size) => {
      // The event S3 sends the import function, with the key encoded as S3 encodes it.
      const object = { key: key.split('/').map(encodeURIComponent).join('/'), size }
      const event = {
        Records: [{ eventSource: 'aws:s3', eventName: 'ObjectCreated:Post', s3: { object } }],
      }
      for (const upload of uploadsFromEvent(event)) await runImport(importer, upload)
      // Anything the import didn't take, such as a key outside imports/, isn't kept.
      files.delete(key)
    },
  })
}

/** A bucket's routes: POST / for presigned uploads and GET /<key> for presigned downloads. */
function localBucketRoutes({ s3, bucket, secretAccessKey, onUpload }: LocalBucketOptions) {
  const routes = new Hono()

  // As the real bucket answers the site, this answers pages served from this machine, such as
  // `pnpm dev` on another port.
  routes.use(async (c, next) => {
    await next()
    const origin = c.req.header('origin')
    if (origin !== undefined && isLoopbackOrigin(origin)) {
      c.header('access-control-allow-origin', origin)
      c.header('vary', 'Origin')
    }
  })

  routes.post('/', async (c) => {
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      return s3Error(c, 400, 'MalformedPOSTRequest')
    }
    const fields = new Map<string, string>()
    for (const [name, value] of form) {
      if (typeof value === 'string') fields.set(name.toLowerCase(), value)
    }

    const policyText = fields.get('policy')
    const signature = fields.get('x-amz-signature')
    const credential = fields.get('x-amz-credential')
    if (policyText === undefined || signature === undefined || credential === undefined) {
      return s3Error(c, 403, 'AccessDenied')
    }
    if (fields.get('x-amz-algorithm') !== 'AWS4-HMAC-SHA256') return s3Error(c, 403, 'AccessDenied')
    if (!sameText(signature, policySignature(policyText, credential, secretAccessKey))) {
      return s3Error(c, 403, 'SignatureDoesNotMatch')
    }

    let policy: ReturnType<typeof decodeUploadPolicy>
    try {
      policy = decodeUploadPolicy({ Policy: policyText })
    } catch {
      return s3Error(c, 400, 'InvalidPolicyDocument')
    }
    if (!(Date.parse(policy.expiration) > Date.now())) return s3Error(c, 403, 'AccessDenied')
    const check = checkPolicy(fields, policy.conditions, bucket)
    if (!check.ok) return s3Error(c, 403, 'AccessDenied')

    const file = form.get('file')
    if (!(file instanceof Blob)) return s3Error(c, 400, 'InvalidArgument')
    const key = fields.get('key')
    if (key === undefined) return s3Error(c, 403, 'AccessDenied')
    if (file.size < check.minBytes) return s3Error(c, 400, 'EntityTooSmall')
    if (file.size > check.maxBytes) return s3Error(c, 400, 'EntityTooLarge')

    const Body = new Uint8Array(await file.arrayBuffer())
    try {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body }))
    } catch (error) {
      if (isDenied(error)) return s3Error(c, 403, 'AccessDenied')
      throw error
    }
    await onUpload?.(key, file.size)
    return c.body(null, 204)
  })

  routes.get('/*', async (c) => {
    const url = new URL(c.req.url)
    const prefix = `/${bucket}/`
    if (!url.pathname.startsWith(prefix)) return s3Error(c, 404, 'NoSuchKey')
    let key: string
    try {
      key = decodeURIComponent(url.pathname.slice(prefix.length))
    } catch {
      return s3Error(c, 400, 'InvalidURI')
    }

    // Signs the same request again at the link's own time, and compares the signatures.
    const signature = url.searchParams.get('X-Amz-Signature')
    const signedAt = amzDate(url.searchParams.get('X-Amz-Date') ?? undefined)
    const expiresIn = Number(url.searchParams.get('X-Amz-Expires'))
    if (signature === null || Number.isNaN(signedAt) || !Number.isInteger(expiresIn)) {
      return s3Error(c, 403, 'AccessDenied')
    }
    // A link may name the caching its answer asks for, which its signature covers.
    const cacheControl = url.searchParams.get('response-cache-control') ?? undefined
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseCacheControl: cacheControl,
    })
    const expected = new URL(
      await getSignedUrl(s3, command, { expiresIn, signingDate: new Date(signedAt) }),
    ).searchParams.get('X-Amz-Signature')
    if (expected === null || !sameText(signature, expected)) {
      return s3Error(c, 403, 'SignatureDoesNotMatch')
    }
    if (Date.now() > signedAt + expiresIn * 1000) return s3Error(c, 403, 'AccessDenied')

    try {
      const found = await s3.send(command)
      const bytes = (await found.Body?.transformToByteArray()) ?? new Uint8Array()
      // S3 says when a file is gzipped, and browsers decompress it.
      const body = found.ContentEncoding === 'gzip' ? gunzipSync(bytes) : bytes
      return c.body(new Uint8Array(body), 200, {
        'content-type': found.ContentType ?? 'binary/octet-stream',
        ...(found.ContentDisposition !== undefined && {
          'content-disposition': found.ContentDisposition,
        }),
        ...(cacheControl !== undefined && { 'cache-control': cacheControl }),
      })
    } catch (error) {
      if (isDenied(error)) return s3Error(c, 403, 'AccessDenied')
      if (errorName(error) === 'NoSuchKey') return s3Error(c, 404, 'NoSuchKey')
      throw error
    }
  })

  return routes
}
