import { gunzipSync, gzipSync } from 'node:zlib'
import type { RecordType } from '@dendrogeny/domain'
import { z } from 'zod'
import type { StoredCopy } from './stream.ts'

/**
 * How a record's copies before and after an entry are kept (ADR 0014, #196): gzip-compressed,
 * in one item under the entry when they fit and in two, `#before` and `#after`, when they
 * don't. A record is at most 300 KB (ADR 0009), so either copy alone always fits.
 */

/** The most compressed bytes one copy item holds, leaving room in DynamoDB's 400 KB for keys. */
export const MAX_COPY_ITEM_BYTES = 350_000

export interface CopyKey {
  type: RecordType
  id: string
}

/** A record's copies: none before a create, none after a deletion. */
export interface StoredCopies {
  before?: StoredCopy
  after?: StoredCopy
}

/** The start of the sort keys of every copy of one record, oldest entry first. */
export function recordCopiesPrefix({ type, id }: CopyKey): string {
  return `RECORD#${type}#${id}#`
}

/** The sort key of a record's copies under one entry, before any `#before` or `#after`. */
export function copySortKey(key: CopyKey, entryId: string): string {
  return `${recordCopiesPrefix(key)}${entryId}`
}

function compress(copies: StoredCopies): Uint8Array {
  // Node writes no time into the gzip header, so the same copies always give the same bytes.
  return new Uint8Array(gzipSync(JSON.stringify(copies)))
}

/** The items to put for a record's copies under an entry, with the stream position they came from. */
export function copyItems(
  treeId: string,
  entryId: string,
  key: CopyKey,
  copies: StoredCopies,
  sequence: string,
): Record<string, unknown>[] {
  const base = { PK: `HIST#${treeId}`, entryId, type: key.type, id: key.id, sequence }
  const sk = copySortKey(key, entryId)
  const together = compress(copies)
  if (together.byteLength <= MAX_COPY_ITEM_BYTES || !copies.before || !copies.after) {
    return [{ ...base, SK: sk, copy: together }]
  }
  return [
    { ...base, SK: `${sk}#before`, copy: compress({ before: copies.before }) },
    { ...base, SK: `${sk}#after`, copy: compress({ after: copies.after }) },
  ]
}

const storedCopySchema = z.object({ version: z.number().int().min(1), data: z.string() })
const storedCopiesSchema = z.object({
  before: storedCopySchema.optional(),
  after: storedCopySchema.optional(),
})

/** The records as they were, each with its ID and version, and how many bytes their data is. */
export interface ReadCopy {
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  /** An owner removed them, so there's neither (#211). */
  removed?: true
  bytes: number
}

/**
 * The item left in place of a record's copies once they're removed (#211): that the entry
 * changed the record, and nothing of what it held.
 */
export function removedCopyItem(
  treeId: string,
  entryId: string,
  key: CopyKey,
): Record<string, unknown> {
  return {
    PK: `HIST#${treeId}`,
    SK: copySortKey(key, entryId),
    entryId,
    type: key.type,
    id: key.id,
    removed: true,
  }
}

function recordFrom(key: CopyKey, copy: StoredCopy): Record<string, unknown> {
  return {
    ...(JSON.parse(copy.data) as Record<string, unknown>),
    id: key.id,
    version: copy.version,
  }
}

/** Reads a record's copy items under one entry, in any order; undefined for none. */
export function readCopy(key: CopyKey, items: Record<string, unknown>[]): ReadCopy | undefined {
  if (items.length === 0) return undefined
  if (items.some((item) => item.removed === true)) return { removed: true, bytes: 0 }
  const copies: StoredCopies = {}
  for (const item of items) {
    const bytes = item.copy
    if (!(bytes instanceof Uint8Array)) throw new TypeError('A copy item holds no copy')
    const parsed = storedCopiesSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')))
    if (parsed.before) copies.before = parsed.before
    if (parsed.after) copies.after = parsed.after
  }
  const size = (copy?: StoredCopy) => (copy ? Buffer.byteLength(copy.data, 'utf8') : 0)
  return {
    ...(copies.before && { before: recordFrom(key, copies.before) }),
    ...(copies.after && { after: recordFrom(key, copies.after) }),
    bytes: size(copies.before) + size(copies.after),
  }
}
