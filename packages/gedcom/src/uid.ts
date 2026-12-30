import { recordIdSchema } from '@dendrogeny/domain'

/**
 * Permanent record IDs in GEDCOM files (#194, ADR 0014). Export writes each record's UUID as
 * `_UID`; import makes a valid UUID from `_UID`, or GEDCOM 7's `UID`, the record's ID, so a
 * downloaded file can be matched to the records it came from.
 */

export type UidReading =
  /** A UUID the record can take as its ID, in lower case with hyphens. */
  | { kind: 'uuid'; id: string }
  /** 128 bits that aren't a usable UUID: another program's ID, kept as it is. */
  | { kind: 'other' }
  /** Not an ID at all. */
  | { kind: 'malformed' }

const HYPHENATED = /^\{?([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\}?$/i
/** 32 hex digits, or 36 with a checksum some programs add, which is ignored. */
const PLAIN = /^([0-9a-f]{32})(?:[0-9a-f]{4})?$/i
const NIL = '00000000-0000-0000-0000-000000000000'
const MAX = 'ffffffff-ffff-ffff-ffff-ffffffffffff'

export function readUid(value: string): UidReading {
  const text = value.trim()
  let hex: string | undefined
  const hyphenated = HYPHENATED.exec(text)
  if (hyphenated) hex = hyphenated.slice(1).join('')
  else hex = PLAIN.exec(text)?.[1]
  if (hex === undefined) return { kind: 'malformed' }

  const lower = hex.toLowerCase()
  const id = [
    lower.slice(0, 8),
    lower.slice(8, 12),
    lower.slice(12, 16),
    lower.slice(16, 20),
    lower.slice(20),
  ].join('-')
  if (id === NIL || id === MAX || !recordIdSchema.safeParse(id).success) return { kind: 'other' }
  return { kind: 'uuid', id }
}

/** A record's ID as export writes it: 32 hex digits in upper case, without hyphens. */
export function uidValue(id: string): string {
  return id.replaceAll('-', '').toUpperCase()
}
