import { z } from 'zod'
import { formatDate, type DatePoint, type GenealogicalDate } from './dates.ts'
import {
  SEXES,
  familyChildSchema,
  recordIdSchema,
  type Family,
  type Name,
  type Person,
  type PersonEvent,
} from './records.ts'

/**
 * The whole tree in compact form, as `GET /api/trees/:treeId/graph` sends it (ADR 0002,
 * ADR 0009): enough for the tree view, search and the relationship finder, without notes,
 * sources or raw GEDCOM. The rules for names and life events live here so the web app and
 * the API agree on them.
 */

const BIRTH_TYPES = ['birth', 'christening', 'baptism'] as const
const DEATH_TYPES = ['death', 'burial', 'cremation'] as const

export const LIFE_EVENT_TYPES = [...BIRTH_TYPES, ...DEATH_TYPES] as const

export const lifeEventSchema = z.object({
  type: z.enum(LIFE_EVENT_TYPES),
  /** The date in words, such as "about 1705". Absent when the event has no date. */
  date: z.string().optional(),
  /** A year for sorting and life spans. Absent for dates that aren't sorted (ADR 0008). */
  year: z.number().int().optional(),
  /** How the year is qualified, for search (#87). Absent for an exact date. */
  qualifier: z.enum(['about', 'before', 'after', 'between']).optional(),
  /** The last year of a range, with the qualifier `between`. */
  endYear: z.number().int().optional(),
})

export const treeGraphPersonSchema = z.object({
  id: recordIdSchema,
  sex: z.enum(SEXES),
  /** The primary name for display; empty when no name was recorded. */
  name: z.string(),
  /** The person's other names, for search, such as a married name. */
  otherNames: z.array(z.string()).optional(),
  birth: lifeEventSchema.optional(),
  death: lifeEventSchema.optional(),
  /** The file of their main photo (ADR 0015). */
  mainPhoto: recordIdSchema.optional(),
})

export const treeGraphFamilySchema = z.object({
  id: recordIdSchema,
  /** The year of the first marriage with a date that sorts, to order someone's partners. */
  year: z.number().int().optional(),
  partners: z.array(recordIdSchema).max(2),
  children: z.array(familyChildSchema),
})

export const treeGraphSchema = z.object({
  /** Also sent as the response's ETag. */
  treeVersion: z.number().int().min(0),
  people: z.array(treeGraphPersonSchema),
  families: z.array(treeGraphFamilySchema),
})

export type LifeEvent = z.infer<typeof lifeEventSchema>
export type TreeGraphPerson = z.infer<typeof treeGraphPersonSchema>
export type TreeGraphFamily = z.infer<typeof treeGraphFamilySchema>
export type TreeGraph = z.infer<typeof treeGraphSchema>

/** Trimmed text with single spaces, or undefined when nothing is left. */
function tidy(text: string | undefined): string | undefined {
  const tidied = text?.replace(/\s+/g, ' ').trim()
  return tidied === '' ? undefined : tidied
}

/**
 * A name for display: given name (or nickname when there is none), surname prefix, surname
 * and suffix, such as "Zoë de Larkspur". A suffix like "Jr." tells namesakes apart, so it
 * stays; a title before the name, like "Rev.", is left to the person's page.
 */
export function displayName(name: Name): string {
  return [tidy(name.given) ?? tidy(name.nickname), name.surnamePrefix, name.surname, name.suffix]
    .map(tidy)
    .filter((part) => part !== undefined)
    .join(' ')
}

/** The calendar year of a point, or undefined for calendars that aren't sorted (ADR 0008). */
function pointYear(point: DatePoint): number | undefined {
  if (point.calendar === 'hebrew' || point.calendar === 'french-republican') return undefined
  // 1700/01 was written so in the old style; its modern year is the later one.
  const year = point.dualYear ? point.year + 1 : point.year
  return point.bce ? -year : year
}

/** The year to sort and show a date by: the first year of a range. */
export function eventYear(date: GenealogicalDate): number | undefined {
  switch (date.kind) {
    case 'phrase':
      return undefined
    case 'between':
      return pointYear(date.from)
    case 'period': {
      const point = date.from ?? date.to
      return point && pointYear(point)
    }
    default:
      return pointYear(date.date)
  }
}

/** How a dated year is qualified, and where a range ends, for search. */
function qualify(date: GenealogicalDate): Pick<LifeEvent, 'qualifier' | 'endYear'> {
  switch (date.kind) {
    case 'about':
    case 'calculated':
    case 'estimated':
      return { qualifier: 'about' }
    case 'before':
    case 'after':
      return { qualifier: date.kind }
    case 'between':
    case 'period': {
      const endYear = date.from && date.to && pointYear(date.to)
      return endYear === undefined ? {} : { qualifier: 'between', endYear }
    }
    default:
      return {}
  }
}

function toLifeEvent(event: PersonEvent & { type: LifeEvent['type'] }): LifeEvent {
  if (!event.date) return { type: event.type }
  const year = eventYear(event.date)
  return {
    type: event.type,
    date: formatDate(event.date),
    ...(year !== undefined && { year, ...qualify(event.date) }),
  }
}

/** The first event of the earliest type in `types` that has a date, else of any. */
function pick(
  events: readonly PersonEvent[],
  types: readonly LifeEvent['type'][],
): LifeEvent | undefined {
  const candidates = types.flatMap((type) =>
    events.filter(
      (event): event is PersonEvent & { type: LifeEvent['type'] } => event.type === type,
    ),
  )
  const chosen = candidates.find((event) => event.date !== undefined) ?? candidates[0]
  return chosen && toLifeEvent(chosen)
}

/**
 * Birth and death for display. A christening or baptism stands in for a birth, and a burial
 * or cremation for a death, when they have a date and it doesn't. A death with no date is
 * kept, so the person is known to have died.
 */
export function lifeEvents(person: Person): { birth?: LifeEvent; death?: LifeEvent } {
  const events = person.events ?? []
  const birth = pick(events, BIRTH_TYPES)
  const death = pick(events, DEATH_TYPES)
  return { ...(birth && { birth }), ...(death && { death }) }
}

function toGraphPerson(person: Person): TreeGraphPerson {
  const [primary, ...others] = person.names
  const name = primary ? displayName(primary) : ''
  const otherNames = [
    ...new Set(others.map(displayName).filter((other) => other !== '' && other !== name)),
  ]
  return {
    id: person.id,
    sex: person.sex,
    name,
    ...(otherNames.length > 0 && { otherNames }),
    ...lifeEvents(person),
    ...(person.mainPhoto && { mainPhoto: person.mainPhoto.fileId }),
  }
}

/** The year of the family's first marriage whose date sorts. */
function marriageYear(family: Family): number | undefined {
  for (const event of family.events ?? []) {
    if (event.type !== 'marriage' || !event.date) continue
    const year = eventYear(event.date)
    if (year !== undefined) return year
  }
  return undefined
}

/** The number in a GEDCOM ID such as F12, for file order; undefined when it has none. */
function fileNumber(family: Family): number | undefined {
  const digits = family.gedcomId?.match(/\d+/)?.[0]
  return digits === undefined ? undefined : Number(digits)
}

/**
 * Families in file order: by the number in their GEDCOM ID, then those added since, by ID.
 * Stored families come back in key order, which says nothing about the file.
 */
function inFileOrder(families: readonly Family[]): Family[] {
  return [...families].sort((a, b) => {
    const [first, second] = [fileNumber(a), fileNumber(b)]
    if (first !== undefined && second !== undefined && first !== second) return first - second
    if (first !== undefined && second === undefined) return -1
    if (first === undefined && second !== undefined) return 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

function toGraphFamily(family: Family): TreeGraphFamily {
  const year = marriageYear(family)
  return {
    id: family.id,
    ...(year !== undefined && { year }),
    partners: [...family.partners],
    children: family.children.map((child) =>
      child.relationships
        ? { personId: child.personId, relationships: { ...child.relationships } }
        : { personId: child.personId },
    ),
  }
}

/** The compact graph of a tree's people and families, at a tree version. */
export function toTreeGraph(
  treeVersion: number,
  people: readonly Person[],
  families: readonly Family[],
): TreeGraph {
  return {
    treeVersion,
    people: people.map(toGraphPerson),
    families: inFileOrder(families).map(toGraphFamily),
  }
}
