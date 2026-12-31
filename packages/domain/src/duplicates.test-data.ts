import { parseDate } from './dates.ts'
import { realisticTree, seeded } from './generated-families.test-data.ts'
import type { Family, Name, Person, PersonEvent, RawGedcom, Source } from './records.ts'

/** Test data: made-up people, written briefly, for finding duplicates (#200). */

/** A name as GEDCOM writes it: "Ada Mary /Fern/". */
export function name(text: string, rest: Partial<Name> = {}): Name {
  const [given = '', surname = ''] = text.split('/').map((part) => part.trim())
  return { ...(given && { given }), ...(surname && { surname }), ...rest }
}

export interface Facts {
  sex?: Person['sex']
  /** Dates as GEDCOM writes them, such as "ABT 1850". */
  born?: string
  bornAt?: string
  baptised?: string
  baptisedAt?: string
  died?: string
  diedAt?: string
  buried?: string
  buriedAt?: string
  raw?: RawGedcom[]
}

function event(type: PersonEvent['type'], date?: string, place?: string): PersonEvent[] {
  if (date === undefined && place === undefined) return []
  return [
    {
      type,
      ...(date !== undefined && { date: parseDate(date).date }),
      ...(place !== undefined && { place: { name: place } }),
    },
  ]
}

/** A person with the names given, the first being the primary one. */
export function someone(id: string, names: string | (string | Name)[], facts: Facts = {}): Person {
  const events = [
    ...event('birth', facts.born, facts.bornAt),
    ...event('baptism', facts.baptised, facts.baptisedAt),
    ...event('death', facts.died, facts.diedAt),
    ...event('burial', facts.buried, facts.buriedAt),
  ]
  return {
    id,
    sex: facts.sex ?? 'unknown',
    names: [names].flat().map((each) => (typeof each === 'string' ? name(each) : each)),
    ...(events.length > 0 && { events }),
    ...(facts.raw && { raw: facts.raw }),
    version: 1,
  }
}

export function couple(id: string, partners: string[], ...children: string[]): Family {
  return { id, partners, children: children.map((personId) => ({ personId })), version: 1 }
}

export function book(id: string, title: string, rest: Partial<Source> = {}): Source {
  return { id, title, ...rest, version: 1 }
}

// --- Large trees ---

export interface Records {
  people: Person[]
  families: Family[]
}

const STARTS = 'Ash Brack Clove Dun Elder Fern Gorse Haw Ivy Larch Moss Nettle Oak Quill Reed'
const ENDS = 'worth ley combe stead wick mere thorpe den gate shaw ridge holm croft field bourne'
const SURNAMES = STARTS.split(' ').flatMap((start) => ENDS.split(' ').map((end) => start + end))
const MALE = (
  'John William Thomas James George Robert Henry Edward Joseph Charles Samuel Richard Peter ' +
  'Walter Arthur Hugh Daniel Alfred Frederick Edmund'
).split(' ')
const FEMALE = (
  'Mary Elizabeth Ann Margaret Sarah Jane Alice Catherine Ellen Martha Agnes Isabella Hannah ' +
  'Emma Harriet Charlotte Lucy Susan Frances Dorothy'
).split(' ')
const PLACES = ['Applecross', 'Wexcombe', 'Nether Dunmere', 'Quillstead', 'Port Larch', 'Mossgate']

/** `realisticTree` with names, dates and places, the same on every run. */
export function namedTree(size: number): Records {
  const { people, families } = realisticTree(size)
  const random = seeded(11)
  const pick = (from: readonly string[]) => from[Math.floor(random() * from.length)] ?? ''
  const born = new Map<string, number>()
  const surname = new Map<string, string>()
  // Families come after the one their first partner was born into.
  for (const family of families) {
    const [first = '', second = ''] = family.partners
    const year = born.get(first) ?? 1600 + Math.floor(random() * 20)
    born.set(first, year)
    if (!surname.has(first)) surname.set(first, pick(SURNAMES))
    if (!born.has(second)) born.set(second, year - 5 + Math.floor(random() * 10))
    if (!surname.has(second)) surname.set(second, pick(SURNAMES))
    family.children.forEach(({ personId }, n) => {
      born.set(personId, year + 22 + n * 2 + Math.floor(random() * 2))
      surname.set(personId, surname.get(first) ?? '')
    })
  }

  const date = (year: number) => {
    const kind = random()
    if (kind < 0.5) return `${String(1 + Math.floor(random() * 28))} JUN ${String(year)}`
    return kind < 0.8 ? String(year) : `ABT ${String(year)}`
  }
  return {
    people: people.map(({ id, sex }) => {
      const given = pick(sex === 'female' ? FEMALE : MALE)
      const year = born.get(id) ?? 1600
      return someone(id, `${given} /${surname.get(id) ?? pick(SURNAMES)}/`, {
        sex,
        ...(random() < 0.85 && { born: date(year), bornAt: pick(PLACES) }),
        ...(random() < 0.5 && { died: date(year + 45 + Math.floor(random() * 40)) }),
      })
    }),
    families: families.map(({ id, partners, children }) =>
      couple(id, [...partners], ...children.map(({ personId }) => personId)),
    ),
  }
}

/**
 * The same tree as another researcher might have it: every ID is new (`P1` becomes `x-P1`),
 * some birth dates are vaguer or missing, and some surnames are spelled differently.
 */
export function retyped(records: Records): Records {
  const random = seeded(23)
  const other = (id: string) => `x-${id}`
  return {
    people: records.people.map((person) => {
      const vague = random()
      const events = (person.events ?? []).flatMap((each) => {
        if (each.type !== 'birth' || each.date?.kind !== 'date') return [each]
        if (vague < 0.1) return []
        const year = String(each.date.date.year)
        return [vague < 0.3 ? { ...each, date: parseDate(`ABT ${year}`).date } : each]
      })
      const misspelled = random() < 0.1
      return {
        ...person,
        id: other(person.id),
        names: person.names.map((each) => ({
          ...each,
          ...(misspelled && each.surname && { surname: each.surname.replace(/e?$/, 'e') }),
        })),
        events,
      }
    }),
    families: records.families.map((family) =>
      couple(
        other(family.id),
        family.partners.map(other),
        ...family.children.map(({ personId }) => other(personId)),
      ),
    ),
  }
}
