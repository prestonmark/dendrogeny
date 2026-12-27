import type { LifeEvent, TreeGraph } from './tree-graph.ts'

/**
 * Finding people by name, and by a year they lived around (#87). The web app indexes the
 * graph once per version and searches it as you type (ADR 0010), so nothing is sent to the
 * API. Words match by their start, ignoring accents, case and order.
 */

/** The most people a search gives unless asked for fewer. */
export const SEARCH_LIMIT = 20

export interface SearchResult {
  personId: string
  /** Every word of the query matched a whole word of a name. */
  wholeWords: boolean
  /** Someone to tell people with the same name apart: their parents, or else their partners. */
  hint?: { relation: 'child' | 'partner'; personIds: string[] }
}

export interface SearchResults {
  /** Best first, up to the limit. */
  people: SearchResult[]
  /** How many people matched in all. */
  total: number
}

export interface PeopleIndex {
  search(query: string, options?: { limit?: number }): SearchResults
}

// --- Words ---

/** Letters that don't break down into a base letter and an accent. */
const LETTERS: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ı: 'i',
}

/** Lower case, without accents or apostrophes. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[øłđðþæœßı]/g, (letter) => LETTERS[letter] ?? letter)
    .replace(/['’ʼ`]/g, '')
}

function wordsOf(text: string): string[] {
  return normalise(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
}

const YEAR = /^\d{4}$/

// --- Years ---

/** How long a life may have been, when only one end of it is known. */
const LONGEST_LIFE = 100
/** How far "about" reaches either side of its year. */
const ABOUT = 5
/** How far "before" and "after" reach from their year. */
const BEFORE_OR_AFTER = 10
/** "Around" a year: how much either side of a life still matches. */
const AROUND = 2

type Span = readonly [first: number, last: number]

/** The years an event may have happened in, or undefined when it has no year. */
function yearsOf(event: LifeEvent | undefined): Span | undefined {
  const year = event?.year
  if (event === undefined || year === undefined) return undefined
  switch (event.qualifier) {
    case 'about':
      return [year - ABOUT, year + ABOUT]
    case 'before':
      return [year - BEFORE_OR_AFTER, year]
    case 'after':
      return [year, year + BEFORE_OR_AFTER]
    case 'between':
      return [year, event.endYear ?? year]
    default:
      return [year, year]
  }
}

/** The years someone may have been alive, or undefined when neither end is dated. */
function lifeOf(birth: LifeEvent | undefined, death: LifeEvent | undefined): Span | undefined {
  const [born, died] = [yearsOf(birth), yearsOf(death)]
  if (born && died) return [born[0], died[1]]
  if (born) return [born[0], born[1] + LONGEST_LIFE]
  if (died) return [died[0] - LONGEST_LIFE, died[1]]
  return undefined
}

// --- Index ---

interface Entry {
  personId: string
  words: readonly string[]
  life: Span | undefined
  birthYear: number | undefined
  /** For ordering by name. */
  sortName: string
  hint?: NonNullable<SearchResult['hint']>
}

function hints(graph: TreeGraph): Map<string, NonNullable<SearchResult['hint']>> {
  const named = new Set(graph.people.filter((person) => person.name !== '').map(({ id }) => id))
  const parents = new Map<string, string[]>()
  const partners = new Map<string, string[]>()
  for (const family of graph.families) {
    const namedPartners = family.partners.filter((partner) => named.has(partner))
    if (namedPartners.length > 0) {
      for (const child of family.children) {
        if (!parents.has(child.personId)) parents.set(child.personId, namedPartners)
      }
    }
    for (const partner of family.partners) {
      const others = namedPartners.filter((other) => other !== partner)
      if (others.length === 0) continue
      const known = partners.get(partner) ?? []
      partners.set(partner, [...known, ...others.filter((other) => !known.includes(other))])
    }
  }
  const result = new Map<string, NonNullable<SearchResult['hint']>>()
  for (const [personId, personIds] of partners) {
    result.set(personId, { relation: 'partner', personIds })
  }
  for (const [personId, personIds] of parents) {
    result.set(personId, { relation: 'child', personIds })
  }
  return result
}

function compare(a: { entry: Entry; whole: boolean }, b: { entry: Entry; whole: boolean }) {
  if (a.whole !== b.whole) return a.whole ? -1 : 1
  const [first, second] = [a.entry.birthYear, b.entry.birthYear]
  if (first !== second) {
    if (first === undefined) return 1
    if (second === undefined) return -1
    return first - second
  }
  if (a.entry.sortName !== b.entry.sortName) return a.entry.sortName < b.entry.sortName ? -1 : 1
  return a.entry.personId < b.entry.personId ? -1 : 1
}

/** An index of the graph's people, to search as often as needed. */
export function indexPeople(graph: TreeGraph): PeopleIndex {
  const hintOf = hints(graph)
  const entries: Entry[] = graph.people.map((person) => {
    const hint = hintOf.get(person.id)
    return {
      personId: person.id,
      words: [...new Set([person.name, ...(person.otherNames ?? [])].flatMap(wordsOf))],
      life: lifeOf(person.birth, person.death),
      birthYear: person.birth?.year,
      sortName: normalise(person.name),
      ...(hint && { hint }),
    }
  })

  return {
    search(query, { limit = SEARCH_LIMIT } = {}) {
      const tokens = wordsOf(query)
      const years = tokens.filter((token) => YEAR.test(token)).map(Number)
      const names = tokens.filter((token) => !YEAR.test(token))
      if (tokens.length === 0) return { people: [], total: 0 }

      const matches: { entry: Entry; whole: boolean }[] = []
      for (const entry of entries) {
        const { life } = entry
        if (years.length > 0) {
          if (!life) continue
          if (!years.every((year) => year >= life[0] - AROUND && year <= life[1] + AROUND)) {
            continue
          }
        }
        let whole = true
        let matched = true
        for (const name of names) {
          let best = 0
          for (const word of entry.words) {
            if (word === name) {
              best = 2
              break
            }
            if (word.startsWith(name)) best = 1
          }
          if (best === 0) {
            matched = false
            break
          }
          if (best === 1) whole = false
        }
        if (matched) matches.push({ entry, whole })
      }

      matches.sort(compare)
      return {
        people: matches.slice(0, limit).map(({ entry, whole }) => ({
          personId: entry.personId,
          wholeWords: whole,
          ...(entry.hint && { hint: entry.hint }),
        })),
        total: matches.length,
      }
    },
  }
}
