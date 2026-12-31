import {
  formatDate,
  type MergeConflict,
  type Person,
  type PersonEvent,
  type Attribute,
  type TreeGraph,
} from '@dendrogeny/domain'
import { familyLinks } from './family-links.ts'
import {
  attributeTitle,
  citedSources,
  eventTitle,
  fullName,
  nameLabel,
  SEX_LABELS,
} from './person-details.ts'
import { NO_NAME } from './relative-words.ts'

/** What the merge page says of two records of one person (#201). Raw GEDCOM is never shown. */

/** One row of the comparison: what each record has, empty for nothing. */
export interface ComparedRow {
  title: string
  cells: [string[], string[]]
}

/** What an event or fact says besides its kind: "1850, Mossbury". */
function detailsOf(event: PersonEvent | Attribute): string {
  return [
    'value' in event ? event.value : undefined,
    event.date && formatDate(event.date),
    event.place?.name,
    event.description,
    event.cause && `cause: ${event.cause}`,
    event.age && `age ${event.age}`,
  ]
    .filter((detail) => detail !== undefined && detail !== '')
    .join(', ')
}

const withDetails = (title: string, event: PersonEvent | Attribute) => {
  const details = detailsOf(event)
  return details === '' ? title : `${title}: ${details}`
}

const count = (n: number) => (n > 0 ? [String(n)] : [])

function cellsFor(person: Person, graph: TreeGraph): [title: string, items: string[]][] {
  const { parents, families } = familyLinks(graph, person.id)
  const names = (ids: readonly string[]) =>
    [...new Set(ids)].map((id) => graph.people.find((each) => each.id === id)?.name || NO_NAME)
  return [
    [
      'Names',
      person.names.map((name) => {
        const label = nameLabel(name.type)
        return label === undefined ? fullName(name) : `${fullName(name)} (${label})`
      }),
    ],
    ['Sex', person.sex === 'unknown' ? [] : [SEX_LABELS[person.sex]]],
    ['Events', (person.events ?? []).map((event) => withDetails(eventTitle(event), event))],
    ['Facts', (person.attributes ?? []).map((fact) => withDetails(attributeTitle(fact), fact))],
    ['Parents', names(parents.map(({ personId }) => personId))],
    ['Partners', names(families.flatMap(({ partner }) => (partner ? [partner.personId] : [])))],
    [
      'Children',
      names(families.flatMap(({ children }) => children.map(({ personId }) => personId))),
    ],
    ['Notes', count(person.notes?.length ?? 0)],
    [
      'Citations',
      count(citedSources(person, []).reduce((sum, { citations }) => sum + citations.length, 0)),
    ],
  ]
}

/**
 * The two side by side, without rows neither has anything for. The second's family is in
 * `secondGraph` when they aren't both in one tree, as when one is in a file (#203).
 */
export function compareRecords(
  first: Person,
  second: Person,
  graph: TreeGraph,
  secondGraph: TreeGraph = graph,
): ComparedRow[] {
  const others = cellsFor(second, secondGraph)
  return cellsFor(first, graph).flatMap(([title, items], index): ComparedRow[] => {
    const other = others[index]?.[1] ?? []
    return items.length + other.length === 0 ? [] : [{ title, cells: [items, other] }]
  })
}

const FACT_TITLES = { sex: 'Sex', birth: 'Birth', death: 'Death' } as const

/** A fact to choose between: its name, and what the first and second record say. */
export function conflictWords(conflict: MergeConflict): {
  title: string
  options: [string, string]
} {
  const title = FACT_TITLES[conflict.fact]
  return conflict.fact === 'sex'
    ? { title, options: [SEX_LABELS[conflict.kept], SEX_LABELS[conflict.merged]] }
    : { title, options: [detailsOf(conflict.kept), detailsOf(conflict.merged)] }
}
