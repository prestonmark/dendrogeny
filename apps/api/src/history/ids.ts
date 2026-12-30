import { randomBytes } from 'node:crypto'

/**
 * A history entry's ID: a UUIDv7 (RFC 9562) at that time, from 10 random bytes. The time comes
 * first, so entries' sort keys sort by time and an entry can still be read by its ID alone
 * (ADR 0014). Entries made in the same millisecond sort in no particular order.
 */
export function entryIdAt(time: Date, random: Uint8Array): string {
  if (random.length < 10) throw new RangeError('An entry ID needs 10 random bytes')
  const bytes = new Uint8Array(16)
  let ms = time.getTime()
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = ms % 256
    ms = Math.floor(ms / 256)
  }
  bytes.set(random.subarray(0, 10), 6)
  bytes[6] = 0x70 | ((bytes[6] ?? 0) & 0x0f)
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f)
  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A new entry ID at that time. */
export function newEntryId(time: Date): string {
  return entryIdAt(time, randomBytes(10))
}
