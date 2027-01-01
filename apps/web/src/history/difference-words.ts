import {
  familyDifferences,
  formatDate,
  mediaDifferences,
  personDifferences,
  sourceDifferences,
  type Attribute,
  type Citation,
  type Family,
  type FamilyDifference,
  type FamilyEvent,
  type GenealogicalDate,
  type HistoryCopy,
  type ItemDifference,
  type Media,
  type MediaDifference,
  type Name,
  type Person,
  type PersonDifference,
  type PersonEvent,
  type Place,
  type Source,
  type SourceDifference,
  type SourceRepository,
} from '@dendrogeny/domain'
import { eventTypeTitle, fullName, nameLabel } from '../people/person-details.ts'
import { NO_NAME } from '../people/relative-words.ts'
import { GONE } from './words.ts'

/**
 * The history's words for each difference between two copies of a record (#197, #214), one
 * line each. Notes are quoted, cut short when long; raw GEDCOM is never shown.
 */

/** What's known of a photo or document a line mentions. */
export interface KnownMedia {
  kind: 'photo' | 'document'
  title?: string
  /** It's no longer in the tree. */
  gone: boolean
}

/** Names of people and titles of sources and photos the lines mention: undefined for those gone. */
export interface NameLookup {
  person(personId: string): string | undefined
  source(sourceId: string): string | undefined
  media(mediaId: string): KnownMedia | undefined
}

/** How long a quoted note may be before it's cut short. */
const QUOTE_LENGTH = 80

function quote(text: string): string {
  const tidied = text.replace(/\s+/g, ' ').trim()
  return `“${tidied.length > QUOTE_LENGTH ? `${tidied.slice(0, QUOTE_LENGTH - 1)}…` : tidied}”`
}

function personName(lookup: NameLookup, personId: string): string {
  const name = lookup.person(personId)
  if (name === undefined) return GONE
  return name || NO_NAME
}

function sourceName(lookup: NameLookup, sourceId: string): string {
  return lookup.source(sourceId) ?? 'a source no longer in the tree'
}

/** A part's value as words, or undefined when it isn't set. */
function valueWords(part: string, value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (part === 'date') return formatDate(value as GenealogicalDate)
  if (part === 'place') return (value as Place).name
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
}

/** Parts shown by their value; any other part changed is only named. */
const SHOWN_PARTS = new Set([
  'label',
  'value',
  'date',
  'place',
  'description',
  'cause',
  'age',
  'page',
])

/** "date from 1850 to about 1850", "cause set to Fever", "age 34 removed", "notes changed". */
function partWords(part: string, before: unknown, after: unknown): string {
  if (!SHOWN_PARTS.has(part)) return `${part} changed`
  const old = valueWords(part, before)
  const now = valueWords(part, after)
  if (old !== undefined && now !== undefined) return `${part} from ${old} to ${now}`
  if (now !== undefined) return `${part} set to ${now}`
  if (old !== undefined) return `${part} ${old} removed`
  return `${part} changed`
}

function partsWords<T extends object>(before: T, after: T, parts: readonly string[]): string {
  return parts
    .map((part) =>
      partWords(
        part,
        (before as Record<string, unknown>)[part],
        (after as Record<string, unknown>)[part],
      ),
    )
    .join('; ')
}

/** Lines for a list's items, each in words from `describe`. */
function itemLines<F extends string, T extends object | string>(
  difference: ItemDifference<F, T>,
  words: {
    added: (item: T) => string
    removed: (item: T) => string
    changed: (before: T, after: T, parts: string[]) => string[]
  },
): string[] {
  switch (difference.change) {
    case 'added':
      return [words.added(difference.after)]
    case 'removed':
      return [words.removed(difference.before)]
    case 'changed':
      return words.changed(difference.before, difference.after, difference.parts)
  }
}

// --- Names ---

const NAME_TEXT_PARTS = new Set([
  'type',
  'prefix',
  'given',
  'surnamePrefix',
  'surname',
  'suffix',
  'nickname',
])

function nameText(name: Name): string {
  const label = nameLabel(name.type)
  return label === undefined ? fullName(name) : `${fullName(name)} (${label})`
}

const nameWords = {
  added: (name: Name) => `Added the name ${nameText(name)}`,
  removed: (name: Name) => `Removed the name ${nameText(name)}`,
  changed: (before: Name, after: Name, parts: string[]) => {
    const others = parts
      .filter((part) => !NAME_TEXT_PARTS.has(part))
      .map((part) => `${part} changed`)
    if (parts.some((part) => NAME_TEXT_PARTS.has(part))) {
      return [[`Changed the name ${nameText(before)} to ${nameText(after)}`, ...others].join('; ')]
    }
    return [`Changed the name ${nameText(after)}: ${others.join('; ')}`]
  },
}

// --- Events and facts ---

type AnyEvent = PersonEvent | FamilyEvent

function eventTitle(event: AnyEvent | Attribute): string {
  if (event.type === 'custom') return event.label ?? ('value' in event ? 'Fact' : 'Event')
  if ('value' in event) return ATTRIBUTE_TITLES[event.type]
  return eventTypeTitle(event.type)
}

const ATTRIBUTE_TITLES: Record<Exclude<Attribute['type'], 'custom'>, string> = {
  occupation: 'Occupation',
  education: 'Education',
  religion: 'Religion',
  nationality: 'Nationality',
  title: 'Title',
  'physical-description': 'Description',
}

/** "Death: 1921, Fernsby", "Occupation: Weaver", or the title alone. */
function eventText(event: AnyEvent | Attribute): string {
  const details = [
    'value' in event ? event.value : undefined,
    event.date && formatDate(event.date),
    event.place?.name,
  ].filter((detail): detail is string => detail !== undefined && detail !== '')
  const title = eventTitle(event)
  return details.length === 0 ? title : `${title}: ${details.join(', ')}`
}

function eventWords<T extends AnyEvent | Attribute>() {
  return {
    added: (event: T) => `Added ${eventText(event)}`,
    removed: (event: T) => `Removed ${eventText(event)}`,
    changed: (before: T, after: T, parts: string[]) => [
      `Changed ${eventTitle(after)}: ${partsWords(before, after, parts)}`,
    ],
  }
}

// --- Notes and citations ---

const noteWords = {
  added: (note: string) => `Added a note: ${quote(note)}`,
  removed: (note: string) => `Removed a note: ${quote(note)}`,
  changed: (before: string, after: string) => [
    `Changed a note from ${quote(before)} to ${quote(after)}`,
  ],
}

function citationWords(lookup: NameLookup) {
  const text = (citation: Citation) => {
    const source = sourceName(lookup, citation.sourceId)
    return citation.page ? `${source}, ${citation.page}` : source
  }
  return {
    added: (citation: Citation) => `Added a citation of ${text(citation)}`,
    removed: (citation: Citation) => `Removed a citation of ${text(citation)}`,
    changed: (before: Citation, after: Citation, parts: string[]) => [
      `Changed a citation of ${sourceName(lookup, after.sourceId)}: ${partsWords(before, after, parts)}`,
    ],
  }
}

// --- Photos and documents ---

/** "the photo “The mill”", "a document", or "a photo no longer in the tree". */
function mediaName(lookup: NameLookup, mediaId: string): string {
  const media = lookup.media(mediaId)
  if (media?.title !== undefined) return `the ${media.kind} ${quote(media.title)}`
  const noun = `a ${media?.kind ?? 'photo or document'}`
  return !media || media.gone ? `${noun} no longer in the tree` : noun
}

function linkWords(lookup: NameLookup) {
  return {
    added: (mediaId: string) => `Added ${mediaName(lookup, mediaId)}`,
    removed: (mediaId: string) => `Removed ${mediaName(lookup, mediaId)}`,
    changed: () => [],
  }
}

// --- Each kind of record ---

/** What changed in a person, a line each. */
export function personDifferenceLines(
  differences: readonly PersonDifference[],
  lookup: NameLookup,
): string[] {
  return differences.flatMap((difference): string[] => {
    switch (difference.field) {
      case 'sex':
        return [valueLine('sex', difference.before, difference.after)]
      case 'names':
        return itemLines(difference, nameWords)
      case 'events':
        return itemLines(difference, eventWords<PersonEvent>())
      case 'attributes':
        return itemLines(difference, eventWords<Attribute>())
      case 'notes':
        return itemLines(difference, noteWords)
      case 'citations':
        return itemLines(difference, citationWords(lookup))
      case 'mainPhoto':
        if (!difference.before) return ['Set the main photo']
        return [difference.after ? 'Changed the main photo' : 'Removed the main photo']
      case 'media':
        return itemLines(difference, linkWords(lookup))
    }
  })
}

/** What changed in a family, a line each. */
export function familyDifferenceLines(
  differences: readonly FamilyDifference[],
  lookup: NameLookup,
): string[] {
  return differences.flatMap((difference): string[] => {
    switch (difference.field) {
      case 'partners':
        return itemLines(difference, {
          added: (personId) => `Added the partner ${personName(lookup, personId)}`,
          removed: (personId) => `Removed the partner ${personName(lookup, personId)}`,
          changed: () => [],
        })
      case 'children':
        return itemLines(difference, {
          added: (child) => `Added the child ${personName(lookup, child.personId)}`,
          removed: (child) => `Removed the child ${personName(lookup, child.personId)}`,
          changed: (before, after) => {
            // A partner with no relationship given is a birth parent.
            const partners = [
              ...new Set([
                ...Object.keys(before.relationships ?? {}),
                ...Object.keys(after.relationships ?? {}),
              ]),
            ]
            const child = personName(lookup, after.personId)
            return partners.flatMap((partnerId) => {
              const old = before.relationships?.[partnerId] ?? 'birth'
              const now = after.relationships?.[partnerId] ?? 'birth'
              return old === now
                ? []
                : [
                    `Changed ${child}'s relationship to ${personName(lookup, partnerId)} from ${old} to ${now}`,
                  ]
            })
          },
        })
      case 'events':
        return itemLines(difference, eventWords<FamilyEvent>())
      case 'notes':
        return itemLines(difference, noteWords)
      case 'citations':
        return itemLines(difference, citationWords(lookup))
      case 'media':
        return itemLines(difference, linkWords(lookup))
    }
  })
}

function repositoryText(repository: SourceRepository): string {
  return repository.callNumber ? `${repository.name}, ${repository.callNumber}` : repository.name
}

/** "Changed title from A to B", "Set author to C", "Removed author D". */
function valueLine(field: string, before: string | undefined, after: string | undefined): string {
  if (before !== undefined && after !== undefined) {
    return `Changed ${field} from ${before} to ${after}`
  }
  if (after !== undefined) return `Set ${field} to ${after}`
  return `Removed ${field} ${before ?? ''}`.trimEnd()
}

/** What changed in a source, a line each. */
export function sourceDifferenceLines(
  differences: readonly SourceDifference[],
  lookup: NameLookup,
): string[] {
  return differences.flatMap((difference): string[] => {
    switch (difference.field) {
      case 'repository':
        return [
          valueLine(
            'repository',
            difference.before && repositoryText(difference.before),
            difference.after && repositoryText(difference.after),
          ),
        ]
      case 'text':
        return [
          valueLine(
            'text',
            difference.before === undefined ? undefined : quote(difference.before),
            difference.after === undefined ? undefined : quote(difference.after),
          ),
        ]
      case 'notes':
        return itemLines(difference, noteWords)
      case 'media':
        return itemLines(difference, linkWords(lookup))
      default:
        return [valueLine(difference.field, difference.before, difference.after)]
    }
  })
}

/** What changed in what's said of a photo or document, a line each. */
export function mediaDifferenceLines(differences: readonly MediaDifference[]): string[] {
  return differences.flatMap((difference): string[] => {
    switch (difference.field) {
      case 'title':
        return [valueLine('title', difference.before, difference.after)]
      case 'date':
        return [
          valueLine(
            'date',
            difference.before && formatDate(difference.before),
            difference.after && formatDate(difference.after),
          ),
        ]
      case 'place':
        return [valueLine('place', difference.before?.name, difference.after?.name)]
      case 'notes':
        return itemLines(difference, noteWords)
    }
  })
}

/** The lines for one record's copies: none when they weren't kept or are too large. */
export function copyLines(copy: HistoryCopy, lookup: NameLookup): string[] {
  if ('unavailable' in copy) return []
  // The schema pairs each type with its record; TypeScript can't narrow the union by it.
  switch (copy.type) {
    case 'person':
      return personDifferenceLines(
        personDifferences(copy.before as Person | undefined, copy.after as Person | undefined),
        lookup,
      )
    case 'family':
      return familyDifferenceLines(
        familyDifferences(copy.before as Family | undefined, copy.after as Family | undefined),
        lookup,
      )
    case 'source':
      return sourceDifferenceLines(
        sourceDifferences(copy.before as Source | undefined, copy.after as Source | undefined),
        lookup,
      )
    case 'media':
      return mediaDifferenceLines(
        mediaDifferences(copy.before as Media | undefined, copy.after as Media | undefined),
      )
  }
}
