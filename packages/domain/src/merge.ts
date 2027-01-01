import { MAX_CHANGES, type Change, type ChangesRequest } from './changes.ts'
import type { GenealogicalDate } from './dates.ts'
import { placeOf, samePlace, spanOf, type Span } from './duplicates.ts'
import { wordsOf } from './folding.ts'
import type { GraphFamily } from './graph.ts'
import {
  MAX_MEDIA_PER_RECORD,
  type Attribute,
  type Citation,
  type Family,
  type FamilyChild,
  type FamilyEvent,
  type Name,
  type Person,
  type PersonEvent,
  type Place,
  type RawGedcom,
  type Source,
} from './records.ts'
import { isDescendant } from './relative-links.ts'

/**
 * Merging two records of one person (ADR 0014, #201): one is kept, and what the other adds goes
 * into it. Pure, so the web app, the tests and merged imports (#202) share the rules. The
 * records given are never changed.
 */

/** Facts a person has once, so two that differ need a choice. */
export type MergeFact = 'sex' | 'birth' | 'death'

export type MergeConflict =
  | { fact: 'sex'; kept: Person['sex']; merged: Person['sex'] }
  | { fact: 'birth' | 'death'; kept: PersonEvent; merged: PersonEvent }

/** Whose fact to keep where they differ: the kept person's unless it says otherwise. */
export type MergeChoices = Partial<Record<MergeFact, 'kept' | 'merged'>>

const ONCE = ['birth', 'death'] as const

// --- Comparing ---

type AnyEvent = PersonEvent | FamilyEvent | Attribute

const wordsText = (text: string) => wordsOf(text).join(' ')

/** The same text after folding. Text with no letters or digits is compared as written. */
function sameText(a: string, b: string): boolean {
  const [first, second] = [wordsText(a), wordsText(b)]
  return first === '' && second === '' ? a.trim() === b.trim() : first === second
}

/** Whether two values agree, as anything does with a missing one. */
function agrees<T>(a: T | undefined, b: T | undefined, same: (a: T, b: T) => boolean): boolean {
  return a === undefined || b === undefined || same(a, b)
}

/** The days a date allows. Unlike when looking for matches, "before 1900" leaves 1900 out. */
function strictSpan(date: GenealogicalDate): Span | undefined {
  const span = spanOf(date)
  if (date.kind === 'before') return span && { ...span, last: span.last - 1 }
  if (date.kind === 'after') return span && { ...span, first: span.first + 1 }
  return span
}

const contains = (outer: Span, inner: Span) =>
  outer.first <= inner.first && outer.last >= inner.last

const widthOf = (span: Span) => span.last - span.first

/** Compares two dates by the days they allow, or by their words when those aren't known. */
function compareSpans(
  a: GenealogicalDate,
  b: GenealogicalDate,
  same: (a: Span, b: Span) => boolean,
): boolean {
  const [first, second] = [strictSpan(a), strictSpan(b)]
  return first && second ? same(first, second) : valueKey(a) === valueKey(b)
}

/** Whether both dates can be true of one event. */
const canAgree = (a: GenealogicalDate, b: GenealogicalDate) =>
  compareSpans(a, b, (first, second) => first.first <= second.last && second.first <= first.last)

const YEAR = 366

/** Whether two dates are surely one: the same, or a day or month and the year it's in. */
const isSameDate = (a: GenealogicalDate, b: GenealogicalDate) =>
  compareSpans(a, b, (first, second) => {
    if (contains(first, second)) return contains(second, first) || widthOf(first) <= YEAR
    return contains(second, first) && widthOf(second) <= YEAR
  })

function isSamePlace(a: Place, b: Place): boolean {
  const [first, second] = [placeOf(a.name), placeOf(b.name)]
  return first && second ? samePlace(first, second) : a.name.trim() === b.name.trim()
}

/** Whether nothing either event says contradicts the other. */
function canBeOne(a: AnyEvent, b: AnyEvent): boolean {
  return (
    a.type === b.type &&
    sameText(a.label ?? '', b.label ?? '') &&
    agrees(a.date, b.date, canAgree) &&
    agrees(a.place, b.place, isSamePlace) &&
    agrees(a.description, b.description, sameText) &&
    agrees(a.cause, b.cause, sameText) &&
    agrees(a.age, b.age, sameText)
  )
}

/** An event that only says it happened. */
const isBare = (event: AnyEvent) =>
  Object.keys(event).every((key) => key === 'type' || key === 'label')

/**
 * Whether two events of a kind that can happen more than once are surely one: the same date, or
 * no dates and the same place or description.
 */
function isSameEvent(a: AnyEvent, b: AnyEvent): boolean {
  if (!canBeOne(a, b)) return false
  if (isBare(a) || isBare(b)) return true
  if (a.date && b.date) return isSameDate(a.date, b.date)
  if (a.date || b.date) return false
  const has = (part: 'place' | 'description') => a[part] !== undefined && b[part] !== undefined
  const saysLittle = [a, b].every((event) => !event.place && event.description === undefined)
  return has('place') || has('description') || saysLittle
}

function isSameAttribute(a: Attribute, b: Attribute): boolean {
  return canBeOne(a, b) && sameText(a.value, b.value) && agrees(a.date, b.date, isSameDate)
}

function isSameName(a: Name, b: Name): boolean {
  const parts = ['surnamePrefix', 'prefix', 'suffix', 'nickname'] as const
  return (
    sameText(a.given ?? '', b.given ?? '') &&
    sameText(a.surname ?? '', b.surname ?? '') &&
    agrees(a.type, b.type, (first, second) => first === second) &&
    parts.every((part) => agrees(a[part], b[part], sameText))
  )
}

// --- Joining ---

/** A value as text that's the same whatever order its fields are in. */
export function valueKey(value: unknown): string {
  return JSON.stringify(value, (_, part: unknown) =>
    typeof part === 'object' && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  )
}

/** The second list's items that the first lacks. */
function newItems<T>(own: readonly T[] = [], theirs: readonly T[] = []): T[] {
  const held = new Set(own.map(valueKey))
  return theirs.filter((item) => {
    const key = valueKey(item)
    if (held.has(key)) return false
    held.add(key)
    return true
  })
}

interface Annotated {
  notes?: string[] | undefined
  citations?: Citation[] | undefined
  raw?: RawGedcom[] | undefined
}

/** The photos and documents of both, for those the other adds to. */
function mediaOf(own: { media?: string[] | undefined }, theirs: { media?: string[] | undefined }) {
  const media = newItems(own.media, theirs.media)
  return media.length > 0 && { media: [...(own.media ?? []), ...media] }
}

/** Notes, citations and raw GEDCOM together, for those the other adds to. */
function annotationsOf(own: Annotated, theirs: Annotated) {
  const [notes, citations, raw] = [
    newItems(own.notes, theirs.notes),
    newItems(own.citations, theirs.citations),
    newItems(own.raw, theirs.raw),
  ]
  return {
    ...(notes.length > 0 && { notes: [...(own.notes ?? []), ...notes] }),
    ...(citations.length > 0 && { citations: [...(own.citations ?? []), ...citations] }),
    ...(raw.length > 0 && { raw: [...(own.raw ?? []), ...raw] }),
  }
}

/** The more exact of two dates that agree: the one allowing fewer days, or the kept one. */
function moreExact(own: GenealogicalDate, theirs: GenealogicalDate): GenealogicalDate {
  const [first, second] = [strictSpan(own), strictSpan(theirs)]
  if (!first || !second) return own
  const within = contains(first, second) && !contains(second, first)
  return within || widthOf(second) < widthOf(first) ? theirs : own
}

/** The more detailed of two names for one place, or the kept one. */
function moreDetailed(own: Place, theirs: Place): Place {
  const parts = (place: Place) => placeOf(place.name)?.parts.size ?? 0
  if (parts(theirs) > parts(own)) return theirs
  // Coordinates belong to the place they were given for.
  return sameText(own.name, theirs.name) ? { ...theirs, ...own } : own
}

/** Two records of one event or fact, with what either lacks filled in. */
function joinEvents<T extends AnyEvent>(own: T, theirs: T): T {
  return {
    ...theirs,
    ...own,
    ...(own.date && theirs.date && { date: moreExact(own.date, theirs.date) }),
    ...(own.place && theirs.place && { place: moreDetailed(own.place, theirs.place) }),
    ...annotationsOf(own, theirs),
  }
}

const joinNames = (own: Name, theirs: Name): Name => ({
  ...theirs,
  ...own,
  ...annotationsOf(own, theirs),
})

/** The first list with the second's items joined to their like, or added after. */
function joinLists<T>(
  own: readonly T[],
  theirs: readonly T[],
  isSame: (a: T, b: T) => boolean,
  join: (own: T, theirs: T) => T,
): T[] {
  const items = [...own]
  // Each is joined at most once, so nothing the second record kept apart is put together.
  const free = new Set(items.keys())
  for (const item of theirs) {
    const at = [...free].find((n) => isSame(own[n] as T, item))
    if (at === undefined) items.push(item)
    else {
      items[at] = join(own[at] as T, item)
      free.delete(at)
    }
  }
  return items
}

// --- People ---

const eventOf = ({ events }: Person, type: 'birth' | 'death') =>
  events?.find((event) => event.type === type)

/** The facts a person has once that differ, each needing a choice. */
export function mergeConflicts(kept: Person, merged: Person): MergeConflict[] {
  const conflicts: MergeConflict[] = []
  if (kept.sex !== 'unknown' && merged.sex !== 'unknown' && kept.sex !== merged.sex) {
    conflicts.push({ fact: 'sex', kept: kept.sex, merged: merged.sex })
  }
  for (const fact of ONCE) {
    const [own, theirs] = [eventOf(kept, fact), eventOf(merged, fact)]
    if (own && theirs && !canBeOne(own, theirs)) {
      conflicts.push({ fact, kept: own, merged: theirs })
    }
  }
  return conflicts
}

function mergeEvents(kept: Person, merged: Person, choices: MergeChoices): PersonEvent[] {
  const events = [...(kept.events ?? [])]
  let others = merged.events ?? []
  for (const fact of ONCE) {
    const [own, theirs] = [eventOf(kept, fact), eventOf(merged, fact)]
    if (!own || !theirs) continue
    others = others.filter((event) => event !== theirs)
    if (canBeOne(own, theirs)) events[events.indexOf(own)] = joinEvents(own, theirs)
    // One of two that differ is kept whole: half of each would be a third version.
    else if (choices[fact] === 'merged') events[events.indexOf(own)] = theirs
  }
  return joinLists(events, others, isSameEvent, joinEvents)
}

/**
 * The kept person with what the other adds. The other's ID stays too, as raw GEDCOM, so a file
 * downloaded before the merge still matches either record.
 */
export function mergePeople(kept: Person, merged: Person, choices: MergeChoices = {}): Person {
  const formerId = {
    tag: '_UID',
    value: merged.id.replaceAll('-', '').toUpperCase(),
    children: [],
  }
  return joinPeople(kept, { ...merged, raw: [...(merged.raw ?? []), formerId] }, choices)
}

/** The kept person with what the other adds, without the other's ID. */
export function joinPeople(kept: Person, merged: Person, choices: MergeChoices = {}): Person {
  const takesSex = merged.sex !== 'unknown' && (kept.sex === 'unknown' || choices.sex === 'merged')
  const events = mergeEvents(kept, merged, choices)
  const attributes = joinLists(
    kept.attributes ?? [],
    merged.attributes ?? [],
    isSameAttribute,
    joinEvents,
  )
  return {
    ...kept,
    sex: takesSex ? merged.sex : kept.sex,
    names: joinLists(kept.names, merged.names, isSameName, joinNames),
    ...(events.length > 0 && { events }),
    ...(attributes.length > 0 && { attributes }),
    ...mediaOf(kept, merged),
    ...(!kept.mainPhoto && merged.mainPhoto && { mainPhoto: merged.mainPhoto }),
    ...annotationsOf(kept, merged),
  }
}

// --- Sources ---

/** One source from two: the first with what it lacks filled in from the second. */
export function mergeSources(kept: Source, merged: Source): Source {
  const { gedcomId } = kept
  return {
    ...merged,
    ...kept,
    ...mediaOf(kept, merged),
    ...annotationsOf(kept, merged),
    // Its GEDCOM ID belongs to the file it came from.
    gedcomId,
  }
}

// --- Families ---

/** A child in both families, or twice in one: the first's relationships win, parent by parent. */
function joinChildren(own: FamilyChild, theirs: FamilyChild): FamilyChild {
  const relationships = { ...theirs.relationships, ...own.relationships }
  return {
    ...own,
    ...(Object.keys(relationships).length > 0 && { relationships }),
  }
}

const isSameChild = (a: FamilyChild, b: FamilyChild) => a.personId === b.personId

/** One family from two of the same couple: the first with what the second adds. */
export function mergeFamilies(kept: Family, merged: Family): Family {
  const events = joinLists(kept.events ?? [], merged.events ?? [], isSameEvent, joinEvents)
  return {
    ...kept,
    partners: [...new Set([...kept.partners, ...merged.partners])],
    children: joinLists(kept.children, merged.children, isSameChild, joinChildren),
    ...(events.length > 0 && { events }),
    ...mediaOf(kept, merged),
    ...annotationsOf(kept, merged),
  }
}

/** The family with one person in the place of another, who may be in it already. */
function replacePerson(family: Family, from: string, to: string): Family {
  const swap = (id: string) => (id === from ? to : id)
  const children: FamilyChild[] = []
  for (const child of family.children) {
    const moved: FamilyChild = {
      ...child,
      personId: swap(child.personId),
      ...(child.relationships && {
        relationships: Object.fromEntries(
          Object.entries(child.relationships).map(([id, kind]) => [swap(id), kind]),
        ),
      }),
    }
    const at = children.findIndex((other) => isSameChild(other, moved))
    const twin = children[at]
    if (!twin) children.push(moved)
    // The kept person's own entry wins, whichever comes first.
    else
      children[at] = child.personId === to ? joinChildren(moved, twin) : joinChildren(twin, moved)
  }
  return { ...family, partners: family.partners.map(swap), children }
}

/** Whether two families are of the same two people. */
const isSameCouple = (a: Family, b: Family) =>
  a.partners.length === 2 &&
  b.partners.length === 2 &&
  a.partners.every((id) => b.partners.includes(id))

/** Whether one has a single parent, who is in the other too, and they share a child. */
function isPartOf(a: Family, b: Family): boolean {
  const [few, many] = a.partners.length <= b.partners.length ? [a, b] : [b, a]
  const [parent] = few.partners
  return (
    few.partners.length === 1 &&
    parent !== undefined &&
    many.partners.includes(parent) &&
    few.children.some((child) => many.children.some((other) => isSameChild(child, other)))
  )
}

/** Whether a record would have more photos and documents than one can hold (ADR 0015). */
const holdsTooMany = ({ media = [] }: { media?: string[] | undefined }) =>
  media.length > MAX_MEDIA_PER_RECORD

const hasPerson = ({ partners, children }: GraphFamily, id: string) =>
  partners.includes(id) || children.some(({ personId }) => personId === id)

// --- The request ---

export type MergeProblem = 'same_person' | 'partners' | 'ancestor'

/**
 * Why two people can't be one, or undefined when they can: merging them would make someone
 * their own partner or ancestor. Every kind of parent counts, step-parents too.
 */
export function mergeProblem(
  tree: { people: readonly { id: string }[]; families: readonly GraphFamily[] },
  a: string,
  b: string,
): MergeProblem | undefined {
  if (a === b) return 'same_person'
  const { families } = tree
  if (families.some(({ partners }) => partners.includes(a) && partners.includes(b))) {
    return 'partners'
  }
  return isDescendant(families, a, b) || isDescendant(families, b, a) ? 'ancestor' : undefined
}

export type Merge =
  | { ok: true; request: ChangesRequest }
  | { ok: false; reason: MergeProblem | 'too_many' | 'too_many_photos' }

/**
 * The changes that merge one person into another, as one request. `families` holds at least
 * every family either is in. Each change names the version it was worked out from, so anything
 * edited since is refused as a conflict.
 */
export function mergeRequest({
  kept,
  merged,
  families,
  choices,
}: {
  kept: Person
  merged: Person
  families: readonly Family[]
  choices?: MergeChoices | undefined
}): Merge {
  const problem = mergeProblem({ people: [kept, merged], families }, kept.id, merged.id)
  if (problem) return { ok: false, reason: problem }

  /** The families the kept person ends up in, as they'll be. */
  const own = families
    .filter((family) => hasPerson(family, kept.id))
    .map((family) => ({ before: family, after: replacePerson(family, merged.id, kept.id) }))
  const moved: typeof own = []
  const joined: Family[] = []
  for (const family of families) {
    if (!hasPerson(family, merged.id) || hasPerson(family, kept.id)) continue
    const after = replacePerson(family, merged.id, kept.id)
    const into =
      own.find((each) => isSameCouple(each.after, after)) ??
      own.find((each) => isPartOf(each.after, after))
    if (into) {
      into.after = mergeFamilies(into.after, after)
      joined.push(family)
    } else moved.push({ before: family, after })
  }

  const { version, ...person } = mergePeople(kept, merged, choices)
  if ([person, ...own.map(({ after }) => after)].some(holdsTooMany)) {
    return { ok: false, reason: 'too_many_photos' }
  }
  const changes: Change[] = [
    { action: 'update', type: 'person', version, record: person },
    ...[...own, ...moved]
      .filter(({ before, after }) => valueKey(before) !== valueKey(after))
      .map(({ after: { version, ...record } }): Change => ({
        action: 'update',
        type: 'family',
        version,
        record,
      })),
    ...joined.map(({ id, version }): Change => ({
      action: 'delete',
      type: 'family',
      id,
      version,
    })),
    { action: 'delete', type: 'person', id: merged.id, version: merged.version },
  ]
  if (changes.length > MAX_CHANGES) return { ok: false, reason: 'too_many' }
  return {
    ok: true,
    request: { changes, about: { kind: 'merge', kept: kept.id, merged: merged.id } },
  }
}
