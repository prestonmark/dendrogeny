import type { Family, Person, RawGedcom, Source } from '@dendrogeny/domain'
import type { TreeToWrite } from '@dendrogeny/gedcom'

interface StoredTree {
  people: Person[]
  families: Family[]
  sources: Source[]
  rawRecords: RawGedcom[]
}

/**
 * Imported records by GEDCOM ID, numbers compared as numbers (I2 before I10), so an
 * exported file keeps the order of the file it came from. Records made in the app have no
 * GEDCOM ID and come last, by ID, so every export of a tree is in the same order.
 */
function inFileOrder<T extends { id: string; gedcomId?: string | undefined }>(records: T[]): T[] {
  return [...records].sort((a, b) => {
    if (a.gedcomId === undefined || b.gedcomId === undefined) {
      if (a.gedcomId !== b.gedcomId) return a.gedcomId === undefined ? 1 : -1
      return a.id.localeCompare(b.id)
    }
    return a.gedcomId.localeCompare(b.gedcomId, 'en', { numeric: true }) || a.id.localeCompare(b.id)
  })
}

/** The stored tree as `writeGedcom` takes it. Records kept raw are already in file order. */
export function treeToWrite({ people, families, sources, rawRecords }: StoredTree): TreeToWrite {
  return {
    people: inFileOrder(people),
    families: inFileOrder(families),
    sources: inFileOrder(sources),
    otherRecords: rawRecords,
  }
}
