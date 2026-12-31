import {
  ageAt,
  eventYear,
  formatDate,
  type Attribute,
  type Citation,
  type Family,
  type FamilyEvent,
  type GenealogicalDate,
  type Name,
  type Person,
  type PersonEvent,
} from '@dendrogeny/domain'

/**
 * What the person page shows from the full records (#86): names, a timeline, facts and the
 * sources cited. Raw GEDCOM is never shown.
 */

/** Trimmed text with single spaces, or undefined when nothing is left. */
function tidy(text: string | undefined): string | undefined {
  const tidied = text?.replace(/\s+/g, ' ').trim()
  return tidied === '' ? undefined : tidied
}

/** Every part of a name, such as "Rev. Silas “Sy” de Quillfeather Jr.". */
export function fullName(name: Omit<Name, 'type'>): string {
  const nickname = tidy(name.nickname)
  return [
    name.prefix,
    name.given,
    nickname && `“${nickname}”`,
    name.surnamePrefix,
    name.surname,
    name.suffix,
  ]
    .map(tidy)
    .filter((part) => part !== undefined)
    .join(' ')
}

const NAME_LABELS: Record<NonNullable<Name['type']>, string> = {
  birth: 'Birth name',
  married: 'Married name',
  aka: 'Also known as',
  other: 'Other name',
}

/** What kind of name it is, or undefined when the record doesn't say. */
export function nameLabel(type: Name['type']): string | undefined {
  return type && NAME_LABELS[type]
}

/** Words for a person's sex. */
export const SEX_LABELS: Record<Person['sex'], string> = {
  female: 'Female',
  male: 'Male',
  other: 'Other',
  unknown: 'Not known',
}

// --- Timeline and facts ---

export interface TimelineItem {
  /** The kind of event or fact, such as "Birth", or a custom type's own label. */
  title: string
  /** In words, such as "about March 1850". */
  date?: string
  place?: string
  /** The event's description or the fact's value. */
  detail?: string
  cause?: string
  /** The other partner, for a family event. */
  partnerId?: string
  /** Age at the time, such as "34", "about 34" or "under 1". */
  age?: string
  notes: string[]
}

const EVENT_TITLES: Record<Exclude<PersonEvent['type'] | FamilyEvent['type'], 'custom'>, string> = {
  birth: 'Birth',
  christening: 'Christening',
  baptism: 'Baptism',
  adoption: 'Adoption',
  death: 'Death',
  burial: 'Burial',
  cremation: 'Cremation',
  census: 'Census',
  residence: 'Residence',
  emigration: 'Emigration',
  immigration: 'Immigration',
  naturalisation: 'Naturalisation',
  graduation: 'Graduation',
  retirement: 'Retirement',
  probate: 'Probate',
  will: 'Will',
  engagement: 'Engagement',
  marriage: 'Marriage',
  divorce: 'Divorce',
  annulment: 'Annulment',
}

const ATTRIBUTE_TITLES: Record<Exclude<Attribute['type'], 'custom'>, string> = {
  occupation: 'Occupation',
  education: 'Education',
  religion: 'Religion',
  nationality: 'Nationality',
  title: 'Title',
  'physical-description': 'Description',
}

type Event = PersonEvent | FamilyEvent

/** The name of a kind of event, such as "Baptism". */
export function eventTypeTitle(type: Exclude<Event['type'], 'custom'>): string {
  return EVENT_TITLES[type]
}

export function eventTitle(event: Event): string {
  return event.type === 'custom' ? (event.label ?? 'Event') : EVENT_TITLES[event.type]
}

export function attributeTitle(attribute: Attribute): string {
  return attribute.type === 'custom'
    ? (attribute.label ?? 'Fact')
    : ATTRIBUTE_TITLES[attribute.type]
}

interface Entry {
  item: TimelineItem
  date?: GenealogicalDate
  /** The event that ages are counted from, which gets no age itself. */
  isStart?: boolean
  isBirth: boolean
}

function itemOf(
  title: string,
  event: Event | Attribute,
  detail: string | undefined,
  partnerId?: string,
): TimelineItem {
  const place = tidy(event.place?.name)
  const cause = tidy(event.cause)
  return {
    title,
    ...(event.date && { date: formatDate(event.date) }),
    ...(place !== undefined && { place }),
    ...(detail !== undefined && { detail }),
    ...(cause !== undefined && { cause }),
    ...(partnerId !== undefined && { partnerId }),
    notes: event.notes ?? [],
  }
}

function attributeDetail(attribute: Attribute): string {
  const description = tidy(attribute.description)
  return description === undefined ? attribute.value : `${attribute.value}, ${description}`
}

const BAPTISMS: ReadonlySet<PersonEvent['type']> = new Set(['christening', 'baptism'])

/** The event ages are counted from: a dated birth, or else a dated christening or baptism. */
function startOfLife(events: readonly PersonEvent[]): PersonEvent | undefined {
  return (
    events.find((event) => event.type === 'birth' && event.date) ??
    events.find((event) => BAPTISMS.has(event.type) && event.date)
  )
}

function ageText(start: PersonEvent | undefined, date: GenealogicalDate | undefined) {
  if (!start?.date || !date) return undefined
  const age = ageAt(start.date, date)
  if (!age) return undefined
  if (age.years === 0) return 'under 1'
  // A baptism may be weeks or years after the birth.
  return age.approximate || start.type !== 'birth' ? `about ${age.years}` : String(age.years)
}

/**
 * The person's events, dated facts and the events of their partner families, in date order.
 * An undated birth comes first; other undated events last, in the order recorded.
 */
export function timeline(person: Person, partnerFamilies: readonly Family[]): TimelineItem[] {
  const events = person.events ?? []
  const start = startOfLife(events)

  const entries: Entry[] = [
    ...events.map((event) => ({
      item: itemOf(eventTitle(event), event, tidy(event.description)),
      date: event.date,
      isStart: event === start,
      isBirth: event.type === 'birth',
    })),
    ...(person.attributes ?? [])
      .filter((attribute) => attribute.date !== undefined)
      .map((attribute) => ({
        item: itemOf(attributeTitle(attribute), attribute, attributeDetail(attribute)),
        date: attribute.date,
        isBirth: false,
      })),
    ...partnerFamilies.flatMap((family) => {
      const partnerId = family.partners.find((partner) => partner !== person.id)
      return (family.events ?? []).map((event) => ({
        item: itemOf(eventTitle(event), event, tidy(event.description), partnerId),
        date: event.date,
        isBirth: false,
      }))
    }),
  ]

  const rank = (entry: Entry) => {
    if (entry.date?.sortKey !== undefined) return 1
    return entry.isBirth ? 0 : 2
  }
  return entries
    .sort((a, b) => {
      const difference = rank(a) - rank(b)
      if (difference !== 0 || rank(a) !== 1) return difference
      return (a.date?.sortKey ?? 0) - (b.date?.sortKey ?? 0)
    })
    .map(({ item, date, isStart }) => {
      const age = isStart ? undefined : ageText(start, date)
      return age === undefined ? item : { ...item, age }
    })
}

/** Facts with no date, such as an occupation, which have no place on the timeline. */
export function facts(person: Person): TimelineItem[] {
  return (person.attributes ?? [])
    .filter((attribute) => attribute.date === undefined)
    .map((attribute) => itemOf(attributeTitle(attribute), attribute, attributeDetail(attribute)))
}

// --- Sources ---

export interface CitationItem {
  /** What it supports, such as "This person", "Birth" or "Name: Hazel Brightwater". */
  about: string
  page?: string
  date?: string
  /** In words, such as "Direct and primary evidence". */
  quality?: string
  text?: string
  notes: string[]
}

export interface CitedSource {
  sourceId: string
  citations: CitationItem[]
}

const QUALITY = ['Unreliable', 'Questionable', 'Secondary evidence', 'Direct and primary evidence']

function citationItem(about: string, citation: Citation): CitationItem {
  const quality = citation.quality === undefined ? undefined : QUALITY[citation.quality]
  return {
    about,
    ...(citation.page !== undefined && { page: citation.page }),
    ...(citation.date && { date: formatDate(citation.date) }),
    ...(quality !== undefined && { quality }),
    ...(citation.text !== undefined && { text: citation.text }),
    notes: citation.notes ?? [],
  }
}

/**
 * The sources cited for the person and their partner families, in the order first cited,
 * each with its citations and what they support.
 */
export function citedSources(person: Person, partnerFamilies: readonly Family[]): CitedSource[] {
  const cited: [about: string, citations: Citation[] | undefined][] = [
    ['This person', person.citations],
    ...person.names.map((name): [string, Citation[] | undefined] => [
      `Name: ${fullName(name)}`,
      name.citations,
    ]),
    ...(person.events ?? []).map((event): [string, Citation[] | undefined] => [
      eventTitle(event),
      event.citations,
    ]),
    ...(person.attributes ?? []).map((attribute): [string, Citation[] | undefined] => [
      attributeTitle(attribute),
      attribute.citations,
    ]),
    ...partnerFamilies.flatMap((family): [string, Citation[] | undefined][] => [
      ...(family.events ?? []).map((event): [string, Citation[] | undefined] => [
        eventTitle(event),
        event.citations,
      ]),
      ['Family', family.citations],
    ]),
  ]

  const bySource = new Map<string, CitationItem[]>()
  for (const [about, citations] of cited) {
    for (const citation of citations ?? []) {
      const items = bySource.get(citation.sourceId) ?? []
      items.push(citationItem(about, citation))
      bySource.set(citation.sourceId, items)
    }
  }
  return [...bySource].map(([sourceId, citations]) => ({ sourceId, citations }))
}

/** A date's year with how sure it is, such as "about 1872", or undefined with no year. */
function yearText(date: GenealogicalDate): string | undefined {
  const year = eventYear(date)
  if (year === undefined) return undefined
  switch (date.kind) {
    case 'about':
    case 'calculated':
    case 'estimated':
      return `about ${String(year)}`
    case 'before':
    case 'after':
      return `${date.kind} ${String(year)}`
    case 'between': {
      const end = eventYear({ kind: 'date', date: date.to, original: '' })
      return end === undefined || end === year
        ? `about ${String(year)}`
        : `between ${String(year)} and ${String(end)}`
    }
    default:
      return String(year)
  }
}

/** The year a couple married, from the first marriage with one, for the Family section (#175). */
export function marriageYear(family: Family): string | undefined {
  for (const event of family.events ?? []) {
    if (event.type !== 'marriage' || event.date === undefined) continue
    const text = yearText(event.date)
    if (text !== undefined) return text
  }
  return undefined
}
