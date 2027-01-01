import type { GenealogicalDate } from './dates.ts'
import type {
  Attribute,
  Citation,
  Family,
  FamilyChild,
  FamilyEvent,
  MainPhoto,
  Media,
  Name,
  Person,
  PersonEvent,
  Place,
  Source,
} from './records.ts'

/**
 * The field-by-field difference of two copies of a record (#197), for the history's entry
 * page. Either copy may be missing: a record created has no copy before, a record deleted none
 * after. The ID, version, GEDCOM ID and raw GEDCOM are never compared, nor is the order of a
 * list.
 */

/** A field with one value, such as a person's sex or a source's title. */
export interface ValueDifference<F extends string, T> {
  field: F
  /** Missing when the field wasn't set before. */
  before?: T
  /** Missing when the field isn't set now. */
  after?: T
}

/** One item of a list that was added, removed or changed. */
export type ItemDifference<F extends string, T> =
  | { field: F; change: 'added'; after: T }
  | { field: F; change: 'removed'; before: T }
  | {
      field: F
      change: 'changed'
      before: T
      after: T
      /** The item's own fields that differ, in the order the record has them. */
      parts: string[]
    }

/** A photo or document it was linked to or unlinked from, by ID (#243). */
type LinkDifference = ItemDifference<'media', string>

export type PersonDifference =
  | ValueDifference<'sex', Person['sex']>
  | ItemDifference<'names', Name>
  | ItemDifference<'events', PersonEvent>
  | ItemDifference<'attributes', Attribute>
  | ItemDifference<'notes', string>
  | ItemDifference<'citations', Citation>
  | ValueDifference<'mainPhoto', MainPhoto>
  | LinkDifference

export type FamilyDifference =
  | ItemDifference<'partners', string>
  | ItemDifference<'children', FamilyChild>
  | ItemDifference<'events', FamilyEvent>
  | ItemDifference<'notes', string>
  | ItemDifference<'citations', Citation>
  | LinkDifference

export type SourceRepository = NonNullable<Source['repository']>

export type SourceDifference =
  | ValueDifference<'title' | 'author' | 'publication' | 'abbreviation' | 'text', string>
  | ValueDifference<'repository', SourceRepository>
  | ItemDifference<'notes', string>
  | LinkDifference

/** What's said of a photo or document. Its file never changes. */
export type MediaDifference =
  | ValueDifference<'title', string>
  | ValueDifference<'date', GenealogicalDate>
  | ValueDifference<'place', Place>
  | ItemDifference<'notes', string>

/** The parts of each kind of item that are compared, in the order the record has them. */
const NAME_PARTS = [
  'type',
  'prefix',
  'given',
  'surnamePrefix',
  'surname',
  'suffix',
  'nickname',
  'notes',
  'citations',
]
const EVENT_PARTS = ['label', 'date', 'place', 'description', 'cause', 'age', 'notes', 'citations']
const ATTRIBUTE_PARTS = ['value', ...EVENT_PARTS]
const CITATION_PARTS = ['page', 'quality', 'date', 'text', 'notes']
const CHILD_PARTS = ['relationships']

/** Never compared: raw GEDCOM is kept only so export can write it back. */
const IGNORED = new Set(['raw'])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Equal in value: keys in any order, a key set to undefined the same as no key. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => same(item, b[index]))
  }
  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      if (!IGNORED.has(key) && !same(a[key], b[key])) return false
    }
    return true
  }
  return false
}

/** The listed fields of two items that differ. */
function partsOf(before: unknown, after: unknown, parts: readonly string[]): string[] {
  if (!isObject(before) || !isObject(after)) return []
  return parts.filter((part) => !same(before[part], after[part]))
}

function valueDifference<F extends string, T>(
  field: F,
  before: T | undefined,
  after: T | undefined,
): ValueDifference<F, T>[] {
  if (same(before, after)) return []
  return [
    {
      field,
      ...(before !== undefined && { before }),
      ...(after !== undefined && { after }),
    },
  ]
}

/**
 * The items of a list that were added, removed or changed. Equal items match first, so a
 * list in another order is no change. Those left pair up by `key`, in order, as changed;
 * the rest were removed or added. Removed items come first, then changed and added ones in
 * the order the later list has them.
 */
function listDifference<F extends string, T>(
  field: F,
  before: readonly T[] = [],
  after: readonly T[] = [],
  key: (item: T) => string,
  parts: readonly string[],
): ItemDifference<F, T>[] {
  const pairedBefore = new Array<number | undefined>(after.length).fill(undefined)
  const used = new Set<number>()
  const changed = new Set<number>()

  after.forEach((item, index) => {
    const match = before.findIndex((old, oldIndex) => !used.has(oldIndex) && same(old, item))
    if (match >= 0) {
      used.add(match)
      pairedBefore[index] = match
    }
  })
  after.forEach((item, index) => {
    if (pairedBefore[index] !== undefined) return
    const match = before.findIndex((old, oldIndex) => !used.has(oldIndex) && key(old) === key(item))
    if (match >= 0) {
      used.add(match)
      pairedBefore[index] = match
      changed.add(index)
    }
  })

  const differences: ItemDifference<F, T>[] = []
  before.forEach((item, index) => {
    if (!used.has(index)) differences.push({ field, change: 'removed', before: item })
  })
  after.forEach((item, index) => {
    const match = pairedBefore[index]
    if (match === undefined) {
      differences.push({ field, change: 'added', after: item })
    } else if (changed.has(index)) {
      const old = before[match] as T
      differences.push({
        field,
        change: 'changed',
        before: old,
        after: item,
        parts: partsOf(old, item, parts),
      })
    }
  })
  return differences
}

const anyName = () => ''
const byPosition = () => ''
const byType = (item: { type: string }) => item.type
const bySource = (citation: Citation) => citation.sourceId
const itself = (value: string) => value

/** One photo replaced by another is a removal and an addition, as for partners. */
const mediaDifference = (before: readonly string[] = [], after: readonly string[] = []) =>
  listDifference('media', before, after, itself, [])

/** What changed in a person between two copies. */
export function personDifferences(
  before: Person | undefined,
  after: Person | undefined,
): PersonDifference[] {
  return [
    ...valueDifference('sex', before?.sex, after?.sex),
    ...listDifference('names', before?.names, after?.names, anyName, NAME_PARTS),
    ...listDifference('events', before?.events, after?.events, byType, EVENT_PARTS),
    ...listDifference('attributes', before?.attributes, after?.attributes, byType, ATTRIBUTE_PARTS),
    ...listDifference('notes', before?.notes, after?.notes, byPosition, []),
    ...listDifference('citations', before?.citations, after?.citations, bySource, CITATION_PARTS),
    ...valueDifference('mainPhoto', before?.mainPhoto, after?.mainPhoto),
    ...mediaDifference(before?.media, after?.media),
  ]
}

/** What changed in a family between two copies. */
export function familyDifferences(
  before: Family | undefined,
  after: Family | undefined,
): FamilyDifference[] {
  return [
    // A partner is a person: one replaced by another is a removal and an addition.
    ...listDifference('partners', before?.partners, after?.partners, itself, []),
    ...listDifference(
      'children',
      before?.children,
      after?.children,
      (child) => child.personId,
      CHILD_PARTS,
    ),
    ...listDifference('events', before?.events, after?.events, byType, EVENT_PARTS),
    ...listDifference('notes', before?.notes, after?.notes, byPosition, []),
    ...listDifference('citations', before?.citations, after?.citations, bySource, CITATION_PARTS),
    ...mediaDifference(before?.media, after?.media),
  ]
}

/** What changed in a source between two copies. */
export function sourceDifferences(
  before: Source | undefined,
  after: Source | undefined,
): SourceDifference[] {
  return [
    ...valueDifference('title', before?.title, after?.title),
    ...valueDifference('author', before?.author, after?.author),
    ...valueDifference('publication', before?.publication, after?.publication),
    ...valueDifference('abbreviation', before?.abbreviation, after?.abbreviation),
    ...valueDifference('text', before?.text, after?.text),
    ...valueDifference('repository', before?.repository, after?.repository),
    ...listDifference('notes', before?.notes, after?.notes, byPosition, []),
    ...mediaDifference(before?.media, after?.media),
  ]
}

/** What changed in what's said of a photo or document between two copies. */
export function mediaDifferences(
  before: Media | undefined,
  after: Media | undefined,
): MediaDifference[] {
  return [
    ...valueDifference('title', before?.title, after?.title),
    ...valueDifference('date', before?.date, after?.date),
    ...valueDifference('place', before?.place, after?.place),
    ...listDifference('notes', before?.notes, after?.notes, byPosition, []),
  ]
}
