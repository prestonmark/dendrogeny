import type { GedcomNode } from './read.ts'
import { readUid } from './uid.ts'

/**
 * A file's records without the photos and documents the tree has already, known by their `_UID`,
 * and without any link to them (ADR 0015, #244). The tree's own details and links stand, and a
 * GEDCOM file never adds any. All other media are for the import to keep raw.
 */
export function withoutOwnMedia(
  records: GedcomNode[],
  ownMedia: ReadonlySet<string> = new Set(),
): GedcomNode[] {
  if (ownMedia.size === 0) return records
  const isOwn = ({ tag, children }: GedcomNode) =>
    tag === 'OBJE' &&
    children.some((child) => {
      if (child.tag !== '_UID' && child.tag !== 'UID') return false
      const reading = readUid(child.value ?? '')
      return reading.kind === 'uuid' && ownMedia.has(reading.id)
    })

  const own = new Set(records.filter(isOwn))
  if (own.size === 0) return records
  // When records share a GEDCOM ID, links lead to the first.
  const targets = new Map<string, GedcomNode>()
  for (const record of records) {
    if (record.xref !== undefined && !targets.has(record.xref)) targets.set(record.xref, record)
  }
  const isLink = ({ pointer }: GedcomNode) => {
    const target = pointer === undefined ? undefined : targets.get(pointer)
    return target !== undefined && own.has(target)
  }
  const pruned = (node: GedcomNode): GedcomNode => {
    const children = node.children.filter((child) => !isLink(child)).map(pruned)
    // The same object where nothing in it changed, as most of a file's don't.
    const isSame =
      children.length === node.children.length &&
      children.every((child, index) => child === node.children[index])
    return isSame ? node : { ...node, children }
  }
  return records.filter((record) => !own.has(record)).map(pruned)
}
