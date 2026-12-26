import type {
  Change,
  Citation,
  Family,
  Person,
  RecordType,
  ValidationIssue,
} from '@dendrogeny/domain'
import type { RecordKey, RecordWrite, Unversioned } from '../records/repository.ts'

/**
 * Turns a changes request into what storage writes (ADR 0009): the requested writes, the
 * records they link to that must exist, and the cascades that keep links whole when a person
 * or source is deleted. Pure, so it is tested without a database.
 */

/** The stored records a plan reads; only the kinds `storedRecordsNeeded` asks for. */
export interface StoredRecords {
  people: readonly Person[]
  families: readonly Family[]
}

export type Plan =
  | {
      ok: true
      writes: RecordWrite[]
      requireExisting: RecordKey[]
      /** The writes include cascades worked out from stored records, read at a tree version. */
      cascades: boolean
    }
  | { ok: false; issues: ValidationIssue[] }

type Path = (string | number)[]

function keyText(type: RecordType, id: string): string {
  return `${type}#${id}`
}

function deletedIds(changes: readonly Change[], type: RecordType): Set<string> {
  return new Set(
    changes.flatMap((change) =>
      change.action === 'delete' && change.type === type ? [change.id] : [],
    ),
  )
}

/** Which stored records the cascades need: families for a person, everything for a source. */
export function storedRecordsNeeded(changes: readonly Change[]): {
  people: boolean
  families: boolean
} {
  const people = deletedIds(changes, 'person').size > 0
  const sources = deletedIds(changes, 'source').size > 0
  return { people: sources, families: people || sources }
}

interface Cited {
  citations?: Citation[] | undefined
}

/** Every citation list in a person or family, with its path, in a fixed order. */
function citationLists(record: Unversioned<Person> | Unversioned<Family>): [Cited, Path][] {
  const lists: [Cited, Path][] = []
  if ('names' in record) {
    record.names.forEach((name, index) => lists.push([name, ['names', index]]))
  }
  ;(record.events ?? []).forEach((event, index) => lists.push([event, ['events', index]]))
  if ('attributes' in record) {
    ;(record.attributes ?? []).forEach((attribute, index) =>
      lists.push([attribute, ['attributes', index]]),
    )
  }
  lists.push([record, []])
  return lists
}

/** The record without citations of the given sources, or undefined when it cites none. */
function withoutCitations<T extends Unversioned<Person> | Unversioned<Family>>(
  record: T,
  sources: Set<string>,
): T | undefined {
  const cites = (holder: Cited) =>
    (holder.citations ?? []).some((citation) => sources.has(citation.sourceId))
  if (!citationLists(record).some(([holder]) => cites(holder))) return undefined

  const strip = <H extends Cited>(holder: H): H => {
    if (!cites(holder)) return holder
    const kept = (holder.citations ?? []).filter((citation) => !sources.has(citation.sourceId))
    const rest: Cited = { ...holder }
    delete rest.citations
    return (kept.length > 0 ? { ...rest, citations: kept } : rest) as H
  }

  const copy = strip({ ...record })
  if ('names' in copy) copy.names = copy.names.map(strip)
  if (copy.events) copy.events = copy.events.map(strip) as typeof copy.events
  if ('attributes' in copy && copy.attributes) copy.attributes = copy.attributes.map(strip)
  return copy
}

/** The family without the given people, or undefined when none of them is in it. */
function withoutPeople(
  family: Unversioned<Family>,
  people: Set<string>,
): Unversioned<Family> | undefined {
  const involved =
    family.partners.some((id) => people.has(id)) ||
    family.children.some((child) => people.has(child.personId))
  if (!involved) return undefined
  return {
    ...family,
    partners: family.partners.filter((id) => !people.has(id)),
    children: family.children
      .filter((child) => !people.has(child.personId))
      .map((child) => {
        if (!child.relationships) return child
        const relationships = Object.fromEntries(
          Object.entries(child.relationships).filter(([partnerId]) => !people.has(partnerId)),
        )
        return Object.keys(relationships).length > 0
          ? { personId: child.personId, relationships }
          : { personId: child.personId }
      }),
  }
}

function unversioned<T extends { version: number }>(record: T): Unversioned<T> {
  const content: Partial<T> = { ...record }
  delete content.version
  return content as Unversioned<T>
}

export function planChanges(changes: readonly Change[], stored: StoredRecords): Plan {
  const requested = new Set(
    changes.map((change) =>
      keyText(change.type, change.action === 'delete' ? change.id : change.record.id),
    ),
  )
  const deletedPeople = deletedIds(changes, 'person')
  const deletedSources = deletedIds(changes, 'source')
  const issues: ValidationIssue[] = []
  const required = new Map<string, RecordKey>()

  /** A link from a requested record: to something deleted here, or to a record that must exist. */
  const link = (type: RecordType, id: string, path: Path) => {
    const deleted =
      type === 'person' ? deletedPeople : type === 'source' ? deletedSources : undefined
    if (deleted?.has(id)) {
      issues.push({ path, code: 'invalid_reference' })
    } else if (!requested.has(keyText(type, id))) {
      required.set(keyText(type, id), { type, id })
    }
  }

  changes.forEach((change, index) => {
    if (change.action === 'delete' || change.type === 'source') return
    const path: Path = ['changes', index, 'record']
    if (change.type === 'family') {
      change.record.partners.forEach((id, at) => {
        link('person', id, [...path, 'partners', at])
      })
      change.record.children.forEach((child, at) => {
        link('person', child.personId, [...path, 'children', at, 'personId'])
      })
    }
    for (const [holder, holderPath] of citationLists(change.record)) {
      ;(holder.citations ?? []).forEach((citation, at) => {
        link('source', citation.sourceId, [...path, ...holderPath, 'citations', at, 'sourceId'])
      })
    }
  })
  if (issues.length > 0) return { ok: false, issues }

  // Cascades: stored records the request doesn't name, changed to drop links to deleted ones.
  const cascaded: RecordWrite[] = []
  if (deletedSources.size > 0) {
    for (const person of stored.people) {
      if (requested.has(keyText('person', person.id))) continue
      const record = withoutCitations(unversioned(person), deletedSources)
      if (record)
        cascaded.push({ action: 'update', type: 'person', version: person.version, record })
    }
  }
  if (deletedPeople.size > 0 || deletedSources.size > 0) {
    for (const family of stored.families) {
      if (requested.has(keyText('family', family.id))) continue
      const original = unversioned(family)
      const withoutDeleted = withoutPeople(original, deletedPeople)
      const record = withoutCitations(withoutDeleted ?? original, deletedSources) ?? withoutDeleted
      if (!record) continue
      cascaded.push(
        record.partners.length === 0 && record.children.length === 0
          ? { action: 'delete', type: 'family', id: family.id, version: family.version }
          : { action: 'update', type: 'family', version: family.version, record },
      )
    }
  }

  return {
    ok: true,
    writes: [...changes, ...cascaded],
    requireExisting: [...required.values()],
    cascades: deletedPeople.size > 0 || deletedSources.size > 0,
  }
}
