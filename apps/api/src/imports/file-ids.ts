import { createHash } from 'node:crypto'

/** Record IDs made up while reading a file, and which they are. */
export interface FileIds {
  newId: () => string
  made: ReadonlySet<string>
}

/**
 * Record IDs for one import's file, the same each time it's read: a merged import reads its file
 * to match it and again to apply it, and the owner's decisions name its people by these IDs
 * (ADR 0014, #202). Another import of the same file gets others.
 */
export function fileIds(importId: string): FileIds {
  const made = new Set<string>()
  return {
    made,
    newId() {
      const bytes = createHash('sha256')
        .update(`${importId} ${String(made.size)}`)
        .digest()
        .subarray(0, 16)
      // A version 8 UUID (RFC 9562): its other bits are for whoever makes it to choose.
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
      const id = bytes
        .toString('hex')
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
      made.add(id)
      return id
    },
  }
}
