import { RECORD_TYPES, type RecordType } from '@dendrogeny/domain'
import { unmarshall } from '@aws-sdk/util-dynamodb'
import { z } from 'zod'
import { FILE_PREFIX } from '../media/files.ts'
import type { StoredFile } from '../media/storage.ts'

/**
 * A DynamoDB stream record as Lambda delivers it, with attribute values in DynamoDB's own JSON.
 * Only the fields the history function reads.
 */
export interface StreamRecord {
  eventID?: string
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE'
  dynamodb: {
    /** Seconds since 1970, to the second in AWS and to the minute in DynamoDB Local. */
    ApproximateCreationDateTime?: number
    Keys?: Record<string, unknown>
    NewImage?: Record<string, unknown>
    OldImage?: Record<string, unknown>
    SequenceNumber?: string
  }
}

/** A record as stored: its version, and its data as the JSON text kept in the table. */
export interface StoredCopy {
  version: number
  data: string
}

/** What a stream record calls for (ADR 0014, #196). */
export type StreamWork =
  | {
      /** A record written by an entry, which names it. */
      kind: 'edit'
      treeId: string
      type: RecordType
      id: string
      entryId: string
      sequence: string
      before?: StoredCopy
      after: StoredCopy
    }
  | {
      /** A record deleted: its entry, if any, is found by its time and what it lists. */
      kind: 'delete'
      treeId: string
      type: RecordType
      id: string
      sequence: string
      at: Date
      before: StoredCopy
    }
  | { kind: 'skip'; reason: 'not_record' | 'unmarked' | 'invalid' }

const PREFIXES: Record<string, RecordType> = {
  'PERSON#': 'person',
  'FAMILY#': 'family',
  'SOURCE#': 'source',
  'MEDIA#': 'media',
}

const keysSchema = z.object({ PK: z.object({ S: z.string() }), SK: z.object({ S: z.string() }) })

const streamRecordSchema = z.object({
  eventName: z.enum(['INSERT', 'MODIFY', 'REMOVE']),
  dynamodb: z.object({
    ApproximateCreationDateTime: z.number(),
    Keys: z.record(z.string(), z.unknown()),
    NewImage: z.record(z.string(), z.unknown()).optional(),
    OldImage: z.record(z.string(), z.unknown()).optional(),
    SequenceNumber: z.string().min(1),
  }),
})

const imageSchema = z.object({
  type: z.enum(RECORD_TYPES),
  id: z.string().min(1),
  version: z.number().int().min(1),
  data: z.string(),
  changeId: z.string().optional(),
})

type Image = z.infer<typeof imageSchema>

function readImage(image: Record<string, unknown> | undefined): Image | undefined {
  if (image === undefined) return undefined
  try {
    const parsed = imageSchema.safeParse(unmarshall(image as Parameters<typeof unmarshall>[0]))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

const copyOf = ({ version, data }: Image): StoredCopy => ({ version, data })

/** The record a key names, when it is a tree's person, family, source or media. */
function recordOf(keys: unknown): { treeId: string; type: RecordType; id: string } | undefined {
  const parsed = keysSchema.safeParse(keys)
  if (!parsed.success) return undefined
  const { PK, SK } = parsed.data
  if (!PK.S.startsWith('TREE#')) return undefined
  for (const [prefix, type] of Object.entries(PREFIXES)) {
    if (SK.S.startsWith(prefix)) {
      return { treeId: PK.S.slice('TREE#'.length), type, id: SK.S.slice(prefix.length) }
    }
  }
  return undefined
}

/** A file whose item has gone from the table, which is what deletes the file (ADR 0015, #236). */
export function removedFileOf(input: unknown): StoredFile | undefined {
  const { eventName, dynamodb } = (input ?? {}) as Partial<StreamRecord>
  if (eventName !== 'REMOVE') return undefined
  const { data: keys } = keysSchema.safeParse(dynamodb?.Keys)
  if (!keys?.PK.S.startsWith('TREE#') || !keys.SK.S.startsWith(FILE_PREFIX)) return undefined
  return { treeId: keys.PK.S.slice('TREE#'.length), fileId: keys.SK.S.slice(FILE_PREFIX.length) }
}

/**
 * Reads one stream record. A create or update carrying a new entry ID is an edit; a deletion
 * is looked for in the entries; anything else is skipped. Pure, so the rules are tested alone.
 */
export function readStreamRecord(input: unknown): StreamWork {
  const keys = (input as { dynamodb?: { Keys?: unknown } } | undefined)?.dynamodb?.Keys
  const parsed = streamRecordSchema.safeParse(input)
  if (!parsed.success) {
    // Keys of something other than a record are skipped, however the rest looks.
    return keys !== undefined && recordOf(keys) === undefined
      ? { kind: 'skip', reason: 'not_record' }
      : { kind: 'skip', reason: 'invalid' }
  }
  const { eventName, dynamodb } = parsed.data
  const record = recordOf(dynamodb.Keys)
  if (!record) return { kind: 'skip', reason: 'not_record' }
  const sequence = dynamodb.SequenceNumber

  if (eventName === 'REMOVE') {
    const old = readImage(dynamodb.OldImage)
    if (!old) return { kind: 'skip', reason: 'invalid' }
    return {
      kind: 'delete',
      ...record,
      sequence,
      at: new Date(dynamodb.ApproximateCreationDateTime * 1000),
      before: copyOf(old),
    }
  }

  const next = readImage(dynamodb.NewImage)
  if (!next) return { kind: 'skip', reason: 'invalid' }
  const old = eventName === 'MODIFY' ? readImage(dynamodb.OldImage) : undefined
  if (eventName === 'MODIFY' && !old) return { kind: 'skip', reason: 'invalid' }
  // Imports and writes made without an entry carry none; a write that kept its old entry ID
  // wasn't made by an entry either.
  if (next.changeId === undefined || next.changeId === old?.changeId) {
    return { kind: 'skip', reason: 'unmarked' }
  }
  return {
    kind: 'edit',
    ...record,
    entryId: next.changeId,
    sequence,
    ...(old && { before: copyOf(old) }),
    after: copyOf(next),
  }
}
