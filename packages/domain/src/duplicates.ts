import { coveredDays, type DatePoint, type GenealogicalDate } from './dates.ts'
import { wordsOf } from './folding.ts'
import { shareNickname, usualSpelling } from './given-names.ts'
import type { ChildRelationship, Family, Person, PersonEvent, Source } from './records.ts'

/**
 * Finding records that are probably the same (#200, ADR 0014): people in one tree, or a file's
 * people, families and sources in a tree. Each pair gets a score, the reasons for it and a
 * band. Pure logic, shared by merging two people (#201) and merged imports (#202).
 */

// --- Weights ---

/** What each reason adds to a pair's score. A negative one counts against the pair. */
export const MATCH_WEIGHTS = {
  same_permanent_id: 100,

  // Names. `same_name` is the same surname and the same given names in full.
  same_name: 45,
  same_surname: 20,
  /** The same surname, but as another of their names, such as a married one. */
  same_other_surname: 15,
  /** Surnames that sound alike. */
  similar_surname: 12,
  same_given_name: 25,
  /** Another spelling, or a middle name only one of them has. */
  similar_given_name: 20,
  nickname: 15,
  initial: 8,
  /** One's given name is the other's middle name. */
  given_as_middle_name: 5,
  different_middle_name: -10,
  different_suffix: -15,

  // Dates. "Similar" dates can be the same; "close" ones can't, but are within two years.
  same_birth_date: 30,
  same_birth_year: 20,
  similar_birth_date: 12,
  close_birth_date: 5,
  same_baptism_date: 15,
  same_baptism_year: 8,
  similar_baptism_date: 4,
  close_baptism_date: 2,
  different_baptism_date: -10,
  same_death_date: 20,
  same_death_year: 12,
  similar_death_date: 6,
  close_death_date: 2,
  same_burial_date: 15,
  same_burial_year: 8,
  similar_burial_date: 4,
  close_burial_date: 2,
  different_burial_date: -10,

  // Places.
  same_birth_place: 8,
  different_birth_place: -5,
  same_baptism_place: 5,
  different_baptism_place: -3,
  same_death_place: 6,
  different_death_place: -5,
  same_burial_place: 5,
  different_burial_place: -3,

  // Relatives. `parent` is one whose sex isn't known on either side.
  same_father: 12,
  different_father: -12,
  same_mother: 12,
  different_mother: -12,
  same_parent: 12,
  same_partner: 15,
  different_partner: -10,
  same_child: 10,
  different_child: -5,
} as const

export type MatchReason = keyof typeof MATCH_WEIGHTS
export const MATCH_REASONS = Object.keys(MATCH_WEIGHTS) as MatchReason[]

/** The lowest score of each band. "Sure" has rules of its own instead. */
export const MATCH_THRESHOLDS = { likely: 75, possible: 50 } as const

export const MATCH_BANDS = ['sure', 'likely', 'possible'] as const
export type MatchBand = (typeof MATCH_BANDS)[number]

/** How far "about" reaches either side of its year, as in search. */
const ABOUT_DAYS = 5 * 365.25
/** Dates further apart than two years can't be the same event. */
const TWO_YEARS = 731
/** How long after a birth its baptism usually is, and after a death its burial. */
const SOON = 365
/** A range wider than this says too little to count for a pair, or to pick a decade by. */
const VAGUE = 30 * 365.25
/** A permanent ID on more records than this in one set was written by mistake. */
const MOST_SHARING_ID = 10

// --- Results ---

/** Two records that are the same: `a` from the first set, `b` from the second. */
export interface RecordMatch {
  a: string
  b: string
}

export interface PersonMatch extends RecordMatch {
  /** 0 to 100. */
  score: number
  band: MatchBand
  reasons: MatchReason[]
}

export interface MatchRecords {
  people: readonly Person[]
  families: readonly Family[]
}

/**
 * People in one tree who are probably the same, best first. Each pair is given once, with its
 * IDs in order. A person is never paired with their own ancestor, descendant or partner.
 */
export function findDuplicates(tree: MatchRecords): PersonMatch[] {
  return matchSets(new PeopleSet(tree))
}

/**
 * The people of one set who are probably people of another, best first: `a` is the first set's
 * person. Someone may have several matches, unless a permanent ID settles it.
 */
export function matchPeople(file: MatchRecords, tree: MatchRecords): PersonMatch[] {
  return matchSets(new PeopleSet(file), new PeopleSet(tree))
}

// --- Permanent IDs ---

interface Identified {
  id: string
  raw?: Person['raw']
}

/** The record's own ID and any other program's kept raw (#194), as 32 hex digits. */
export function permanentIds({ id, raw = [] }: Identified): string[] {
  const kept = raw.flatMap(({ tag, value }) => {
    if ((tag !== '_UID' && tag !== 'UID') || value === undefined) return []
    const hex = value.toLowerCase().replace(/[\s{}-]/g, '')
    // The last four of 36 are a checksum.
    if (!/^(?:[0-9a-f]{32}|[0-9a-f]{36})$/.test(hex)) return []
    const digits = hex.slice(0, 32)
    return /^(?:0+|f+)$/.test(digits) ? [] : [digits]
  })
  return [...new Set([id.toLowerCase().replaceAll('-', ''), ...kept])]
}

/** Where each permanent ID is held, without those on so many records that they mean nothing. */
function holders(records: readonly Identified[]): Map<string, number[]> {
  const held = new Map<string, number[]>()
  records.forEach((record, n) => {
    for (const id of permanentIds(record)) push(held, id, n)
  })
  for (const [id, numbers] of held) if (numbers.length > MOST_SHARING_ID) held.delete(id)
  return held
}

// --- Names ---

/** The American Soundex code of a folded name, or the name itself outside Latin letters. */
function soundsLike(surname: string): string {
  const letters = surname.replace(/[^a-z]/g, '')
  if (!/^[a-z]/.test(surname) || letters === '') return surname
  let code = letters.charAt(0)
  let last = SOUNDS[code]
  for (const letter of letters.slice(1)) {
    // H and W are silent between letters of one sound; a vowel separates them.
    if (letter === 'h' || letter === 'w') continue
    const sound = SOUNDS[letter]
    if (sound !== undefined && sound !== last) code += sound
    last = sound
  }
  return code.padEnd(4, '0').slice(0, 4)
}

const SOUNDS: Record<string, string> = Object.fromEntries(
  ['bfpv', 'cgjkqsxz', 'dt', 'l', 'mn', 'r'].flatMap((letters, n) =>
    letters.split('').map((letter) => [letter, String(n + 1)]),
  ),
)

interface GivenName {
  words: string[]
  /** The words, each in its usual spelling. */
  usual: string[]
  nicknames: string[]
}

type NameReason = Extract<
  MatchReason,
  'same_given_name' | 'similar_given_name' | 'nickname' | 'initial' | 'given_as_middle_name'
>

interface GivenMatch {
  reason: NameReason
  /** Both have middle names, and none in common. */
  middlesDiffer: boolean
}

const isInitial = (word: string) => word.length === 1

/** How two single given names agree, or undefined when they don't. */
function compareWords(
  first: GivenName,
  second: GivenName,
  n: number,
  m: number,
): NameReason | undefined {
  const [word = '', other = ''] = [first.words[n], second.words[m]]
  if (isInitial(word) || isInitial(other)) return word[0] === other[0] ? 'initial' : undefined
  if (word === other) return 'same_given_name'
  const [usual = '', otherUsual = ''] = [first.usual[n], second.usual[m]]
  if (usual === otherUsual) return 'similar_given_name'
  return shareNickname(usual, otherUsual) ? 'nickname' : undefined
}

function compareGiven(first: GivenName, second: GivenName): GivenMatch | undefined {
  const found = compareWords(first, second, 0, 0)
  if (found) {
    if (first.words.length === 1 && second.words.length === 1) {
      return { reason: found, middlesDiffer: false }
    }
    const middlesDiffer =
      first.words.length > 1 &&
      second.words.length > 1 &&
      !first.words.some(
        (_, n) => n > 0 && second.words.some((__, m) => m > 0 && compareWords(first, second, n, m)),
      )
    const identical = first.words.join(' ') === second.words.join(' ')
    const reason = found === 'same_given_name' && !identical ? 'similar_given_name' : found
    return { reason, middlesDiffer }
  }
  const known = (a: GivenName, b: GivenName) =>
    a.nicknames.some((each) => each === b.usual[0] || b.nicknames.includes(each))
  if (known(first, second) || known(second, first)) {
    return { reason: 'nickname', middlesDiffer: false }
  }
  const middle = (a: GivenName, b: GivenName) =>
    !isInitial(a.words[0] ?? '') && b.usual.indexOf(a.usual[0] ?? '', 1) > 0
  if (middle(first, second) || middle(second, first)) {
    return { reason: 'given_as_middle_name', middlesDiffer: false }
  }
  return undefined
}

const SUFFIXES: Record<string, string> = { junior: 'jr', jnr: 'jr', senior: 'sr', snr: 'sr' }

// --- Dates ---

/** The days a date allows, as Julian Day Numbers. An open end is infinite. */
export interface Span {
  first: number
  last: number
  /** The year, for a date in one year and not "about" it. */
  year?: number
}

export function spanOf(date: GenealogicalDate | undefined): Span | undefined {
  if (date === undefined || date.kind === 'phrase') return undefined
  if (date.kind === 'between' || date.kind === 'period') {
    const end = (point: DatePoint | undefined, open: number) =>
      point ? coveredDays(point) : { first: open, last: open }
    const [from, to] = [end(date.from, -Infinity), end(date.to, Infinity)]
    return from && to && { first: from.first, last: to.last }
  }
  const days = coveredDays(date.date)
  if (days === undefined) return undefined
  switch (date.kind) {
    case 'date':
      return days
    case 'before':
      return { first: -Infinity, last: days.first }
    case 'after':
      return { first: days.last, last: Infinity }
    default:
      return { first: days.first - ABOUT_DAYS, last: days.last + ABOUT_DAYS }
  }
}

const isVague = (span: Span) => span.last - span.first > VAGUE

/** Days from the end of one span to the start of the other: 0 when they share a day. */
const gap = (a: Span, b: Span) => Math.max(0, b.first - a.last, a.first - b.last)

type DateMatch = 'same_date' | 'same_year' | 'similar' | 'close' | 'different'

/** How two dates of one event agree, or undefined when that says nothing. */
function compareDates(a: Span, b: Span): DateMatch | undefined {
  if (a.year !== undefined && a.year === b.year) {
    const sameDay = a.first === a.last && b.first === b.last && a.first === b.first
    return sameDay ? 'same_date' : 'same_year'
  }
  const days = gap(a, b)
  // The same day can fall in different years: 1 January in one calendar, December in another.
  if (days === 0 && a.first === a.last && b.first === b.last) return 'same_date'
  if (days > TWO_YEARS) return 'different'
  if (days > 0) return 'close'
  return isVague(a) || isVague(b) ? undefined : 'similar'
}

// --- Events ---

const EVENTS = ['birth', 'baptism', 'death', 'burial'] as const
type EventKind = (typeof EVENTS)[number]

const KINDS: Partial<Record<PersonEvent['type'], EventKind>> = {
  birth: 'birth',
  christening: 'baptism',
  baptism: 'baptism',
  death: 'death',
  burial: 'burial',
  cremation: 'burial',
}

export interface PlaceName {
  whole: string
  parts: Set<string>
}

export function placeOf(text: string): PlaceName | undefined {
  const parts = text.split(',').map((part) => wordsOf(part).join(' '))
  const named = parts.filter((part) => part !== '')
  return named.length === 0 ? undefined : { whole: named.join(' '), parts: new Set(named) }
}

const isWithin = (a: PlaceName, b: PlaceName) => [...a.parts].every((part) => b.parts.has(part))

/** The same place, though one may be given in more detail. */
export function samePlace(a: PlaceName, b: PlaceName): boolean {
  return a.whole === b.whole || isWithin(a, b) || isWithin(b, a)
}

// --- People ---

/** What a person's record says, ready to compare. */
interface Profile {
  id: string
  sex: Person['sex']
  given: GivenName[]
  surnames: { text: string; code: string; primary: boolean }[]
  suffix: string | undefined
  /** The first of each kind that has a date, and that has a place. */
  dates: Partial<Record<EventKind, Span>>
  places: Partial<Record<EventKind, PlaceName>>
}

function profileOf(person: Person): Profile {
  const profile: Profile = {
    id: person.id,
    sex: person.sex,
    given: [],
    surnames: [],
    suffix: undefined,
    dates: {},
    places: {},
  }
  person.names.forEach((name, n) => {
    const nicknames = wordsOf(name.nickname ?? '').map(usualSpelling)
    const given = wordsOf(name.given ?? '')
    const words = given.length > 0 ? given : wordsOf(name.nickname ?? '')
    if (words.length > 0) profile.given.push({ words, usual: words.map(usualSpelling), nicknames })

    const surname = wordsOf(name.surname ?? '').join('')
    const prefixed = wordsOf(name.surnamePrefix ?? '').join('') + surname
    for (const text of surname === '' ? [] : new Set([surname, prefixed])) {
      profile.surnames.push({ text, code: soundsLike(text), primary: n === 0 })
    }
  })
  const suffix = wordsOf(person.names[0]?.suffix ?? '').join('')
  if (suffix !== '') profile.suffix = SUFFIXES[suffix] ?? suffix

  for (const event of person.events ?? []) {
    const kind = KINDS[event.type]
    if (kind === undefined) continue
    const span = profile.dates[kind] ?? spanOf(event.date)
    if (span) profile.dates[kind] = span
    const place = profile.places[kind] ?? (event.place && placeOf(event.place.name))
    if (place) profile.places[kind] = place
  }
  return profile
}

interface Comparison {
  /** Undefined when they can't be the same person. */
  reasons?: MatchReason[]
  score: number
}

const IMPOSSIBLE: Comparison = { score: 0 }

const scoreOf = (reasons: readonly MatchReason[]) =>
  reasons.reduce((sum, reason) => sum + MATCH_WEIGHTS[reason], 0)

/** Compares two people by what their own records say, without their relatives. */
function compareFacts(a: Profile, b: Profile): Comparison {
  if ((a.sex === 'male' && b.sex === 'female') || (a.sex === 'female' && b.sex === 'male')) {
    return IMPOSSIBLE
  }
  const given = bestGiven(a, b)
  if (given === 'different' || !canBothBeTrue(a, b) || !canBothBeTrue(b, a)) return IMPOSSIBLE

  const reasons = nameReasons(a, b, given)
  for (const kind of EVENTS) {
    const [date, other] = [a.dates[kind], b.dates[kind]]
    const match = date && other && compareDates(date, other)
    if (match === 'different' && (kind === 'birth' || kind === 'death')) return IMPOSSIBLE
    const reason = match && dateReason(kind, match)
    if (reason) reasons.push(reason)
    if (kind === 'baptism' && !bothHave(a, b, 'birth', 'baptism')) {
      if (soonAfter(a, b, 'birth', 'baptism')) reasons.push('similar_birth_date')
    }
    if (kind === 'burial' && !bothHave(a, b, 'death', 'burial')) {
      if (soonAfter(a, b, 'death', 'burial')) reasons.push('similar_death_date')
    }
    const [place, otherPlace] = [a.places[kind], b.places[kind]]
    if (place && otherPlace) {
      reasons.push(`${samePlace(place, otherPlace) ? 'same' : 'different'}_${kind}_place`)
    }
  }
  return { reasons, score: scoreOf(reasons) }
}

function dateReason(kind: EventKind, match: DateMatch): MatchReason | undefined {
  if (match === 'same_date' || match === 'same_year') {
    return match === 'same_date' ? `same_${kind}_date` : `same_${kind}_year`
  }
  if (match !== 'different') return `${match}_${kind}_date`
  return kind === 'baptism' || kind === 'burial' ? `different_${kind}_date` : undefined
}

/** Whether either kind of event is dated for both, so there's no need to compare across them. */
function bothHave(a: Profile, b: Profile, ...kinds: EventKind[]): boolean {
  return kinds.some((kind) => a.dates[kind] && b.dates[kind])
}

/** Whether one's event, such as a birth, was soon before the other's, such as a baptism. */
function soonAfter(a: Profile, b: Profile, before: EventKind, after: EventKind): boolean {
  const check = (first: Span | undefined, then: Span | undefined) =>
    first !== undefined &&
    then !== undefined &&
    !isVague(first) &&
    !isVague(then) &&
    gap(first, { first: then.first - SOON, last: then.last }) === 0
  return check(a.dates[before], b.dates[after]) || check(b.dates[before], a.dates[after])
}

/** Whether `b`'s dates allow `a`'s, across different kinds of event. Asked both ways round. */
function canBothBeTrue(a: Profile, b: Profile): boolean {
  const { birth, baptism, death } = a.dates
  const [diedBy, buriedBy] = [b.dates.death?.last, b.dates.burial?.last]
  const gone = Math.min(diedBy ?? Infinity, buriedBy ?? Infinity)
  // Alive after the other had died.
  if (birth && birth.first > gone) return false
  if (baptism && baptism.first > gone) return false
  // Born well after the other was baptised, or died well after the other was buried.
  if (birth && b.dates.baptism && birth.first > b.dates.baptism.last + TWO_YEARS) return false
  if (death && b.dates.burial && death.first > b.dates.burial.last + TWO_YEARS) return false
  return true
}

/** The best match of any of their given names, or undefined when either has none. */
function bestGiven(a: Profile, b: Profile): GivenMatch | 'different' | undefined {
  if (a.given.length === 0 || b.given.length === 0) return undefined
  let best: GivenMatch | undefined
  for (const first of a.given) {
    for (const second of b.given) {
      const match = compareGiven(first, second)
      if (match && (!best || weightOf(match) > weightOf(best))) best = match
    }
  }
  return best ?? 'different'
}

const weightOf = ({ reason, middlesDiffer }: GivenMatch) =>
  MATCH_WEIGHTS[reason] + (middlesDiffer ? MATCH_WEIGHTS.different_middle_name : 0)

type SurnameReason = Extract<MatchReason, 'same_surname' | 'same_other_surname' | 'similar_surname'>

function bestSurname(a: Profile, b: Profile): SurnameReason | undefined {
  let best: SurnameReason | undefined
  for (const first of a.surnames) {
    for (const second of b.surnames) {
      if (first.text === second.text) {
        if (first.primary && second.primary) return 'same_surname'
        best = 'same_other_surname'
      } else if (first.code === second.code) best ??= 'similar_surname'
    }
  }
  return best
}

function nameReasons(a: Profile, b: Profile, given: GivenMatch | undefined): MatchReason[] {
  const surname = bestSurname(a, b)
  const reasons: MatchReason[] = []
  if (surname === 'same_surname' && given?.reason === 'same_given_name') reasons.push('same_name')
  else {
    if (surname) reasons.push(surname)
    if (given) reasons.push(given.reason)
  }
  if (given?.middlesDiffer) reasons.push('different_middle_name')
  if (a.suffix !== undefined && b.suffix !== undefined && a.suffix !== b.suffix) {
    reasons.push('different_suffix')
  }
  return reasons
}

// --- Sets ---

interface Relatives {
  fathers: number[]
  mothers: number[]
  /** Parents whose sex isn't recorded as male or female. */
  others: number[]
  partners: number[]
  children: number[]
}

/** Links that make someone a parent, as in the family graph; step and foster links don't. */
const LINEAGE: ReadonlySet<ChildRelationship> = new Set(['birth', 'adopted', 'unknown'])

/** The people of a tree or a file, by number, with their relatives. */
class PeopleSet {
  readonly profiles: Profile[]
  readonly relatives: Relatives[]
  readonly holders: Map<string, number[]>
  /** Everyone's parents of any kind, for telling generations apart. */
  private readonly parents: number[][]
  private readonly ancestry = new Map<number, Set<number>>()

  constructor({ people, families }: MatchRecords) {
    this.profiles = people.map(profileOf)
    this.holders = holders(people)
    this.parents = people.map(() => [])
    this.relatives = people.map(() => ({
      fathers: [],
      mothers: [],
      others: [],
      partners: [],
      children: [],
    }))
    const numbers = new Map(people.map(({ id }, n) => [id, n]))
    for (const { partners, children } of families) {
      for (const partnerId of partners) {
        const partner = numbers.get(partnerId)
        if (partner === undefined) continue
        const relatives = this.relatives[partner]
        for (const otherId of partners) {
          const other = numbers.get(otherId)
          if (other !== undefined && other !== partner) relatives?.partners.push(other)
        }
        for (const { personId, relationships } of children) {
          const child = numbers.get(personId)
          if (child === undefined) continue
          this.parents[child]?.push(partner)
          if (!LINEAGE.has(relationships?.[partnerId] ?? 'birth')) continue
          relatives?.children.push(child)
          const sex = people[partner]?.sex
          const role = sex === 'male' ? 'fathers' : sex === 'female' ? 'mothers' : 'others'
          this.relatives[child]?.[role].push(partner)
        }
      }
    }
  }

  /** Whether they're partners, or one descends from the other. */
  areRelated(a: number, b: number): boolean {
    return (
      this.relatives[a]?.partners.includes(b) === true ||
      this.ancestorsOf(a).has(b) ||
      this.ancestorsOf(b).has(a)
    )
  }

  private ancestorsOf(person: number): Set<number> {
    let found = this.ancestry.get(person)
    if (!found) {
      found = new Set(this.parents[person])
      // A set gives what's added while it's read, so this reaches every generation once.
      for (const ancestor of found) for (const next of this.parents[ancestor] ?? []) found.add(next)
      this.ancestry.set(person, found)
    }
    return found
  }
}

// --- Candidates ---

/** Julian Day Number of about 1 January in the year 0, and the days in ten years. */
const YEAR_ZERO = 1_721_060
const DECADE = 3_652.425

/** The decades someone may have been born in, or undefined when that's unknown or too vague. */
function decadesOf({ dates }: Profile): [first: number, last: number] | undefined {
  const span = dates.birth ?? dates.baptism
  if (!span || isVague(span)) return undefined
  const decade = (day: number) => Math.floor((day - YEAR_ZERO) / DECADE)
  return [decade(span.first), decade(span.last)]
}

/** The sounds of someone's surnames. People without one are compared with each other. */
function codesOf({ surnames, given }: Profile): Set<string> {
  if (surnames.length === 0) return new Set(given.length > 0 ? [''] : [])
  return new Set(surnames.map(({ code }) => code))
}

/**
 * People by the sound of their surnames and the decade of their birth, so each is compared with
 * a few others rather than everyone.
 */
class Candidates {
  private readonly blocks = new Map<
    string,
    { all: number[]; undated: number[]; decades: Map<number, number[]> }
  >()
  /** Who last saw each person, so nobody is given twice. */
  private readonly seenBy: number[]

  constructor(profiles: readonly Profile[]) {
    this.seenBy = profiles.map(() => -1)
    profiles.forEach((profile, n) => {
      const decades = decadesOf(profile)
      for (const code of codesOf(profile)) {
        let block = this.blocks.get(code)
        if (!block) {
          block = { all: [], undated: [], decades: new Map() }
          this.blocks.set(code, block)
        }
        block.all.push(n)
        if (!decades) block.undated.push(n)
        else for (let at = decades[0]; at <= decades[1]; at++) push(block.decades, at, n)
      }
    })
  }

  /** People to compare someone with. `seeker` is a number no other call uses. */
  *of(profile: Profile, seeker: number): Generator<number> {
    const decades = decadesOf(profile)
    for (const code of codesOf(profile)) {
      const block = this.blocks.get(code)
      if (!block) continue
      const lists = [decades ? block.undated : block.all]
      if (decades) {
        for (let at = decades[0] - 1; at <= decades[1] + 1; at++) {
          lists.push(block.decades.get(at) ?? [])
        }
      }
      for (const list of lists) {
        for (const n of list) {
          if (this.seenBy[n] === seeker) continue
          this.seenBy[n] = seeker
          yield n
        }
      }
    }
  }
}

// --- Matching ---

/** Matches one set with another, or with itself when there's no other. */
function matchSets(first: PeopleSet, other?: PeopleSet): PersonMatch[] {
  const second = other ?? first
  const matches: PersonMatch[] = []
  const pairing = new Pairing(first, second)

  const add = (a: number, b: number, reasons: MatchReason[], score: number, band: MatchBand) => {
    const ids = [first.profiles[a]?.id ?? '', second.profiles[b]?.id ?? '']
    if (!other) ids.sort()
    const [idA = '', idB = ''] = ids
    matches.push({ a: idA, b: idB, score, band, reasons })
  }

  for (const [a, bs] of pairing.identified) {
    for (const b of bs) {
      if (other || (a < b && !first.areRelated(a, b))) add(a, b, ['same_permanent_id'], 100, 'sure')
    }
  }

  // Between two sets, an ID settles who someone is.
  const settled = new Set(other ? [...pairing.identified.values()].flatMap((bs) => [...bs]) : [])
  const candidates = new Candidates(second.profiles)
  first.profiles.forEach((profile, a) => {
    if (other && pairing.identified.has(a)) return
    for (const b of candidates.of(profile, a)) {
      if (other ? settled.has(b) : b <= a || pairing.identified.get(a)?.has(b)) continue
      const reasons = pairing.compare(a, b)
      if (!reasons || (!other && first.areRelated(a, b))) continue
      const score = Math.max(0, Math.min(100, scoreOf(reasons)))
      const band = bandOf(profile, second.profiles[b], reasons, score)
      if (band) add(a, b, reasons, score, band)
    }
  })
  return matches.sort((x, y) => y.score - x.score || compareText(x.a, y.a) || compareText(x.b, y.b))
}

function bandOf(
  a: Profile,
  b: Profile | undefined,
  reasons: readonly MatchReason[],
  score: number,
): MatchBand | undefined {
  if (score < MATCH_THRESHOLDS.possible) return undefined
  if (reasons.some((reason) => MATCH_WEIGHTS[reason] < 0)) return 'possible'
  const sure =
    a.sex !== 'unknown' &&
    a.sex === b?.sex &&
    reasons.includes('same_name') &&
    reasons.includes('same_birth_date') &&
    reasons.some((reason) => CLOSEST.has(reason))
  if (sure) return 'sure'
  return score >= MATCH_THRESHOLDS.likely ? 'likely' : 'possible'
}

/** A matching parent or partner, which a sure match needs. */
const CLOSEST: ReadonlySet<MatchReason> = new Set([
  'same_father',
  'same_mother',
  'same_parent',
  'same_partner',
])

type RelativeMatch = 'same' | 'different' | undefined

/** Compares people of two sets, including their relatives. */
class Pairing {
  private readonly first: PeopleSet
  private readonly second: PeopleSet
  /** Who has the same permanent ID as whom. */
  readonly identified = new Map<number, Set<number>>()
  /** Relatives already compared: the same couple is compared for each of their children. */
  private readonly relativeMatches = new Map<number, RelativeMatch>()

  constructor(first: PeopleSet, second: PeopleSet) {
    this.first = first
    this.second = second
    for (const [id, as] of first.holders) {
      for (const b of second.holders.get(id) ?? []) {
        for (const a of as) {
          if (first === second && a === b) continue
          const known = this.identified.get(a) ?? new Set()
          this.identified.set(a, known.add(b))
        }
      }
    }
  }

  /** Every reason for and against, or undefined when they can't match. */
  compare(a: number, b: number): MatchReason[] | undefined {
    const [profile, other] = [this.first.profiles[a], this.second.profiles[b]]
    const [relatives, others] = [this.first.relatives[a], this.second.relatives[b]]
    if (!profile || !other || !relatives || !others) return undefined
    const facts = compareFacts(profile, other)
    if (!facts.reasons || facts.score + MOST_FROM_RELATIVES < MATCH_THRESHOLDS.possible) {
      return undefined
    }

    const reasons = [...facts.reasons]
    const relate = (
      kind: 'father' | 'mother' | 'partner' | 'child',
      as: number[],
      bs: number[],
    ) => {
      const match = this.compareGroups(as, bs)
      if (match) reasons.push(`${match}_${kind}`)
    }
    relate('father', relatives.fathers, others.fathers)
    relate('mother', relatives.mothers, others.mothers)
    const parents = ({ fathers, mothers, others: rest }: Relatives) => [
      ...fathers,
      ...mothers,
      ...rest,
    ]
    const unsexed =
      this.compareGroups(relatives.others, parents(others)) === 'same' ||
      this.compareGroups(parents(relatives), others.others) === 'same'
    if (unsexed) reasons.push('same_parent')
    relate('partner', relatives.partners, others.partners)
    relate('child', relatives.children, others.children)

    // Without a parent or partner in common, someone who looks as much like the other's parent
    // is probably that parent: a father and son of the same name.
    if (!reasons.some((reason) => CLOSEST.has(reason))) {
      const score = facts.score
      for (const p of parents(others)) if (this.factsScore(a, p) >= score) return undefined
      for (const p of parents(relatives)) if (this.factsScore(p, b) >= score) return undefined
    }
    return reasons
  }

  private factsScore(a: number, b: number): number {
    const [profile, other] = [this.first.profiles[a], this.second.profiles[b]]
    return profile && other && this.first !== this.second ? compareFacts(profile, other).score : 0
  }

  /** The same when any two match, and different when every two clearly differ. */
  private compareGroups(as: readonly number[], bs: readonly number[]): RelativeMatch {
    let different = as.length > 0 && bs.length > 0
    for (const a of as) {
      for (const b of bs) {
        const match = this.compareRelatives(a, b)
        if (match === 'same') return 'same'
        if (match !== 'different') different = false
      }
    }
    return different ? 'different' : undefined
  }

  private compareRelatives(a: number, b: number): RelativeMatch {
    if (this.first === this.second && a === b) return 'same'
    if (this.identified.get(a)?.has(b)) return 'same'
    const key = a * this.second.profiles.length + b
    if (this.relativeMatches.has(key)) return this.relativeMatches.get(key)
    const [profile, other] = [this.first.profiles[a], this.second.profiles[b]]
    const match = profile && other && compareAsRelatives(profile, other)
    this.relativeMatches.set(key, match)
    return match
  }
}

/** The most that relatives can add, so pairs that can't reach a band are dropped early. */
const MOST_FROM_RELATIVES = scoreOf([
  'same_father',
  'same_mother',
  'same_parent',
  'same_partner',
  'same_child',
])

/** Whether two people's relatives are the same person, going by names unless dates forbid it. */
function compareAsRelatives(a: Profile, b: Profile): RelativeMatch {
  const { reasons } = compareFacts(a, b)
  if (!reasons) return 'different'
  if (a.given.length === 0 || b.given.length === 0) return undefined
  if (reasons.includes('given_as_middle_name')) return undefined
  if (a.surnames.length === 0 || b.surnames.length === 0 || bestSurname(a, b)) return 'same'
  // A woman may be recorded by her married surname, so only a man's counts against him.
  return a.sex === 'male' && b.sex === 'male' ? 'different' : undefined
}

// --- Families and sources ---

/** The first record of the second set with the same permanent ID as each of the first's. */
function identify(as: readonly Identified[], bs: readonly Identified[]): Map<number, number> {
  const held = holders(bs)
  const found = new Map<number, number>()
  for (const [id, numbers] of holders(as)) {
    const b = held.get(id)?.[0]
    if (b !== undefined) for (const a of numbers) if (!found.has(a)) found.set(a, b)
  }
  return found
}

/**
 * The first set's families found in the second, given which people are the same: `people` maps
 * the first set's person IDs to the second's. Families match when both partners do, or when one
 * has a single parent, by that parent and a child. The same permanent ID comes first.
 */
export function matchFamilies(
  file: readonly Family[],
  tree: readonly Family[],
  people: ReadonlyMap<string, string>,
): RecordMatch[] {
  const identified = identify(file, tree)
  const byPartner = new Map<string, Family[]>()
  for (const family of tree) for (const id of family.partners) push(byPartner, id, family)

  return file.flatMap((family, n) => {
    const known = tree[identified.get(n) ?? -1]
    if (known) return [{ a: family.id, b: known.id }]

    const partners = family.partners.flatMap((id) => people.get(id) ?? [])
    const children = new Set(family.children.map(({ personId }) => people.get(personId)))
    let best: { id: string; rank: number } | undefined
    for (const other of new Set(partners.flatMap((id) => byPartner.get(id) ?? []))) {
      const shared = other.children.filter(({ personId }) => children.has(personId)).length
      const couple =
        partners.length === 2 && other.partners.every((partner) => partners.includes(partner))
      const both = couple && other.partners.length === 2
      const single = family.partners.length === 1 || other.partners.length === 1
      if (!both && !(single && shared > 0)) continue
      // Any couple goes before a single parent, however many children they share.
      const rank = both ? shared + 1_000_000 : shared
      if (!best || rank > best.rank) best = { id: other.id, rank }
    }
    return best ? [{ a: family.id, b: best.id }] : []
  })
}

/**
 * The first set's sources found in the second: the same permanent ID, or the same title, author
 * and publication. One that only one of them gives keeps them apart, since nobody reviews these.
 */
export function matchSources(file: readonly Source[], tree: readonly Source[]): RecordMatch[] {
  const identified = identify(file, tree)
  const details = ({ title, author = '', publication = '' }: Source) => {
    const parts = [title, author, publication].map((part) => wordsOf(part).join(' '))
    return parts[0] === '' ? undefined : parts.join('\n')
  }
  const byDetails = new Map<string, Source>()
  for (const source of tree) {
    const key = details(source)
    if (key !== undefined && !byDetails.has(key)) byDetails.set(key, source)
  }
  return file.flatMap((source, n) => {
    const match = tree[identified.get(n) ?? -1] ?? byDetails.get(details(source) ?? '')
    return match ? [{ a: source.id, b: match.id }] : []
  })
}

// --- Helpers ---

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
