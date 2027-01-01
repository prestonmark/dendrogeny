import type { Family, Media, Person, RawGedcom, Source } from '@dendrogeny/domain'
import type { TreeToWrite } from '@dendrogeny/gedcom'

interface StoredTree {
  people: Person[]
  families: Family[]
  sources: Source[]
  rawRecords: RawGedcom[]
  media: Media[]
}

// One collator for every comparison: `localeCompare` with options builds a new one each time,
// which made sorting 10,000 people take most of a second in Lambda.
const gedcomIdOrder = new Intl.Collator('en', { numeric: true })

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
    return gedcomIdOrder.compare(a.gedcomId, b.gedcomId) || a.id.localeCompare(b.id)
  })
}

/** The stored tree as `writeGedcom` takes it. Records kept raw are already in file order. */
export function treeToWrite({
  people,
  families,
  sources,
  rawRecords,
  media,
}: StoredTree): TreeToWrite {
  return {
    people: inFileOrder(people),
    families: inFileOrder(families),
    sources: inFileOrder(sources),
    otherRecords: rawRecords,
    media: inFileOrder(media),
  }
}
