import {
  wordsOf,
  type MediaSummary,
  type SourceSummary,
  type TreeGraph,
  type TreeGraphFamily,
  type TreeGraphPerson,
} from '@dendrogeny/domain'
import { listOf, NO_NAME } from '../people/relative-words.ts'
import type { Choice, Choices } from '../search/ChoiceField.tsx'

/*
 * Sorting, narrowing and searching all of a tree's photos and documents (#242), and choosing the
 * families and sources to link them to. The list is already in the browser, so nothing typed is
 * sent anywhere.
 */

/** How the list is being looked at. */
export interface Look {
  show: 'all' | 'photos' | 'documents' | 'unlinked'
  sort: 'added' | 'taken'
  text: string
}

export const EVERYTHING: Look = { show: 'all', sort: 'added', text: '' }

interface ById {
  people: ReadonlyMap<string, TreeGraphPerson>
  families: ReadonlyMap<string, TreeGraphFamily>
}

// Worked out once for each version of a tree, as a list can name hundreds of people.
const byIdOf = new WeakMap<TreeGraph, ById>()

function byId(graph: TreeGraph): ById {
  let maps = byIdOf.get(graph)
  if (!maps) {
    maps = {
      people: new Map(graph.people.map((person) => [person.id, person])),
      families: new Map(graph.families.map((family) => [family.id, family])),
    }
    byIdOf.set(graph, maps)
  }
  return maps
}

/** The words someone can be found by: those of all their names. */
function nameWords(person: TreeGraphPerson | undefined): string[] {
  return person ? [person.name, ...(person.otherNames ?? [])].flatMap(wordsOf) : []
}

const startAWord = (typed: readonly string[], words: readonly string[]) =>
  typed.every((start) => words.some((word) => word.startsWith(start)))

// Kept for as long as the list and the graph are, so that each key typed has little to do.
const wordsFor = new WeakMap<TreeGraph, WeakMap<MediaSummary, readonly string[]>>()

/** The words one can be found by: its title, its place, and who it's linked to. */
function searchWords(media: MediaSummary, graph: TreeGraph): readonly string[] {
  let known = wordsFor.get(graph)
  if (!known) wordsFor.set(graph, (known = new WeakMap()))
  let words = known.get(media)
  if (!words) {
    const { people, families } = byId(graph)
    const linked = [
      ...(media.people ?? []),
      ...(media.families ?? []).flatMap((id) => families.get(id)?.partners ?? []),
    ]
    words = [
      ...wordsOf(media.title ?? ''),
      ...wordsOf(media.place ?? ''),
      ...linked.flatMap((id) => nameWords(people.get(id))),
    ]
    known.set(media, words)
  }
  return words
}

const SHOWN: Record<Look['show'], (media: MediaSummary) => boolean> = {
  all: () => true,
  photos: ({ format }) => format !== 'pdf',
  documents: ({ format }) => format === 'pdf',
  unlinked: ({ people = [], families = [], sources = [] }) =>
    people.length + families.length + sources.length === 0,
}

/** Oldest first, with those without a date that sorts last. */
const byTaken = (a: MediaSummary, b: MediaSummary) => {
  const [first, second] = [a.date?.sortKey ?? Infinity, b.date?.sortKey ?? Infinity]
  return first === second ? 0 : first - second
}
const byAdded = (a: MediaSummary, b: MediaSummary) => {
  const [first, second] = [a.addedAt ?? '', b.addedAt ?? '']
  return first === second ? 0 : first < second ? 1 : -1
}
/** By title, with those without one last. The ID keeps the order the same each time. */
const byTitle = (a: MediaSummary, b: MediaSummary) =>
  Number(a.title === undefined) - Number(b.title === undefined) ||
  (a.title ?? '').localeCompare(b.title ?? '') ||
  a.id.localeCompare(b.id)

const ORDERS: Record<Look['sort'], (a: MediaSummary, b: MediaSummary) => number> = {
  added: (a, b) => byAdded(a, b) || byTaken(a, b) || byTitle(a, b),
  taken: (a, b) => byTaken(a, b) || byAdded(a, b) || byTitle(a, b),
}

/** What to show of a tree's photos and documents, in order. */
export function chooseMedia(
  all: readonly MediaSummary[],
  graph: TreeGraph,
  { show, sort, text }: Look,
): MediaSummary[] {
  const typed = wordsOf(text)
  return all
    .filter(
      (media) =>
        SHOWN[show](media) && (typed.length === 0 || startAWord(typed, searchWords(media, graph))),
    )
    .sort(ORDERS[sort])
}

// --- Families in words ---

const nameOf = (graph: TreeGraph, personId: string) =>
  byId(graph).people.get(personId)?.name || NO_NAME

/** The IDs of the families still in the tree. */
export function familiesIn({ families = [] }: MediaSummary, graph: TreeGraph): string[] {
  return families.filter((id) => byId(graph).families.has(id))
}

/** Such as "Zoë Larkspur and Rowan Larkspur", or undefined for one not in the tree. */
export function familyWords(graph: TreeGraph, familyId: string): string | undefined {
  const family = byId(graph).families.get(familyId)
  if (!family) return undefined
  const partners = family.partners.map((id) => nameOf(graph, id))
  if (partners.length === 1) return `${partners.join('')}, partner not recorded`
  if (partners.length > 1) return listOf(partners)
  if (family.children.length > 0) return `Parents of ${childrenWords(graph, family)}`
  return 'A family with no one recorded'
}

/** More than this many children are counted, not named. */
const MAX_CHILDREN = 4

function childrenWords(graph: TreeGraph, { children }: TreeGraphFamily): string {
  const names = children.map(({ personId }) => nameOf(graph, personId))
  if (names.length <= MAX_CHILDREN) return listOf(names)
  return listOf([
    ...names.slice(0, MAX_CHILDREN - 1),
    `${String(names.length - MAX_CHILDREN + 1)} others`,
  ])
}

/** What tells a family from others of the same people. */
function familyHint(graph: TreeGraph, family: TreeGraphFamily): string | undefined {
  const parts = [
    ...(family.year !== undefined ? [`married ${String(family.year)}`] : []),
    ...(family.partners.length > 0 && family.children.length > 0
      ? [`parents of ${childrenWords(graph, family)}`]
      : []),
  ].join(', ')
  return parts === '' ? undefined : parts.charAt(0).toUpperCase() + parts.slice(1)
}

// --- Choosing what to link ---

/** The most matches shown at once, as for people. */
const MAX_CHOICES = 20
const NOTHING = { items: [], total: 0 }

/** The tree's families, found by the names of their partners and children. */
export function familyChoices(graph: TreeGraph): Choices {
  const { people } = byId(graph)
  const entries = graph.families.map((family) => {
    const partners = family.partners.flatMap((id) => nameWords(people.get(id)))
    return {
      family,
      partners,
      everyone: [
        ...partners,
        ...family.children.flatMap(({ personId }) => nameWords(people.get(personId))),
      ],
    }
  })
  return {
    search: (text) => {
      const typed = wordsOf(text)
      if (typed.length === 0) return NOTHING
      const found = entries
        .filter(({ everyone }) => startAWord(typed, everyone))
        .map(({ family, partners }) => ({
          family,
          // Those with the partners asked for come before those of their children.
          rank: startAWord(typed, partners) ? 0 : 1,
          label: familyWords(graph, family.id) ?? '',
        }))
        .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
      return {
        items: found.slice(0, MAX_CHOICES).map(({ family, label }): Choice => {
          const hint = familyHint(graph, family)
          return { id: family.id, label, ...(hint !== undefined && { hint }) }
        }),
        total: found.length,
      }
    },
  }
}

/** The tree's sources, found by their titles. */
export function sourceChoices(sources: readonly SourceSummary[]): Choices {
  const entries = sources.map(({ id, title }) => ({ id, label: title, words: wordsOf(title) }))
  return {
    search: (text) => {
      const typed = wordsOf(text)
      if (typed.length === 0) return NOTHING
      const found = entries.filter(({ words }) => startAWord(typed, words))
      return {
        items: found.slice(0, MAX_CHOICES).map(({ id, label }): Choice => ({ id, label })),
        total: found.length,
      }
    },
  }
}
