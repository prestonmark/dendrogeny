import { describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import { buildFamilyGraph } from './graph.ts'
import type { Family, Name, Person, PersonEvent } from './records.ts'
import {
  displayName,
  eventYear,
  lifeEvents,
  toTreeGraph,
  treeGraphSchema,
  type TreeGraph,
} from './tree-graph.ts'

// Made-up people (CLAUDE.md), some from fixtures/synthetic/sample-family-5.5.1.ged. The size of
// a large tree's graph is tested in apps/api/src/graph/size.test.ts, which can use Node.

let lastId = 0
/** A new record ID. The domain package has no Node types, so no crypto.randomUUID. */
function randomUUID(): string {
  lastId += 1
  return `00000000-0000-4000-8000-${String(lastId).padStart(12, '0')}`
}

function person(overrides: Partial<Person> = {}): Person {
  return { id: randomUUID(), sex: 'female', names: [], version: 1, ...overrides }
}

function event(type: PersonEvent['type'], text?: string): PersonEvent {
  return text === undefined ? { type } : { type, date: parseDate(text).date }
}

describe('displayName', () => {
  it.each<[string, Name, string]>([
    ['given name and surname', { given: 'Josiah', surname: 'Quillfeather' }, 'Josiah Quillfeather'],
    [
      'a surname prefix',
      { given: 'Zoë', surnamePrefix: 'de', surname: 'Larkspur' },
      'Zoë de Larkspur',
    ],
    [
      'a suffix, which tells namesakes apart',
      { given: 'Rupert', surname: 'Quillfeather', suffix: 'Esq.' },
      'Rupert Quillfeather Esq.',
    ],
    [
      'no title before the name',
      { prefix: 'Rev.', given: 'Silas', surname: 'Quillfeather' },
      'Silas Quillfeather',
    ],
    ['only a surname', { surname: 'Wickersham' }, 'Wickersham'],
    ['only a given name', { given: 'Wren' }, 'Wren'],
    [
      'the nickname when there is no given name',
      { nickname: 'Gid', surname: 'Quillfeather' },
      'Gid Quillfeather',
    ],
    [
      'the given name over the nickname',
      { given: 'Gideon', nickname: 'Gid', surname: 'Quillfeather' },
      'Gideon Quillfeather',
    ],
    ['extra spaces tidied', { given: '  Mary  Ann ', surname: ' Fernsby ' }, 'Mary Ann Fernsby'],
  ])('uses %s', (_, name, expected) => {
    expect(displayName(name)).toBe(expected)
  })
})

describe('eventYear', () => {
  it.each<[string, number | undefined]>([
    ['12 APR 1725', 1725],
    ['MAR 1752', 1752],
    ['ABT 1705', 1705],
    ['EST 1702', 1702],
    ['CAL 1706', 1706],
    ['BEF 1760', 1760],
    ['AFT 1790', 1790],
    ['BET 1727 AND 1730', 1727],
    ['FROM 1750 TO 1785', 1750],
    ['TO 1785', 1785],
    ['INT 1825 (shortly after the mill fire)', 1825],
    ['@#DJULIAN@ 3 FEB 1749', 1749],
  ])('gives %s the year %s', (text, year) => {
    expect(eventYear(parseDate(text).date)).toBe(year)
  })

  it('gives a dual year its modern year', () => {
    expect(eventYear(parseDate('15 MAR 1700/01').date)).toBe(1701)
  })

  it.each(['@#DFRENCH R@ 12 BRUM 2', '@#DHEBREW@ 5 TSH 5600', '(during the great frost)'])(
    'gives %s no year, since it is shown as written but not sorted',
    (text) => {
      expect(eventYear(parseDate(text).date)).toBeUndefined()
    },
  )
})

describe('lifeEvents', () => {
  it('takes the birth and death, with the date in words and its year', () => {
    const prudence = person({ events: [event('birth', 'ABT 1705'), event('death', 'BEF 1760')] })
    expect(lifeEvents(prudence)).toEqual({
      birth: { type: 'birth', date: 'about 1705', year: 1705, qualifier: 'about' },
      death: { type: 'death', date: 'before 1760', year: 1760, qualifier: 'before' },
    })
  })

  it('says how a year is qualified, for search, and where a range ends', () => {
    const qualified = (text: string) => lifeEvents(person({ events: [event('birth', text)] })).birth
    expect(qualified('1705')).toEqual({ type: 'birth', date: '1705', year: 1705 })
    expect(qualified('CAL 1705')).toMatchObject({ year: 1705, qualifier: 'about' })
    expect(qualified('EST 1705')).toMatchObject({ year: 1705, qualifier: 'about' })
    expect(qualified('AFT 1705')).toMatchObject({ year: 1705, qualifier: 'after' })
    expect(qualified('BET 1703 AND 1707')).toMatchObject({
      year: 1703,
      qualifier: 'between',
      endYear: 1707,
    })
    expect(qualified('FROM 1703 TO 1707')).toMatchObject({
      year: 1703,
      qualifier: 'between',
      endYear: 1707,
    })
    // A period open at one end, or a phrase, says nothing more than its year.
    expect(qualified('FROM 1703')).toEqual({ type: 'birth', date: 'from 1703', year: 1703 })
    expect(qualified('(after the flood)')).toEqual({ type: 'birth', date: 'after the flood' })
  })

  it('falls back to a christening or baptism, and to a burial or cremation', () => {
    const someone = person({
      events: [event('burial', 'MAR 1755'), event('baptism', '1730'), event('christening', '1729')],
    })
    expect(lifeEvents(someone)).toEqual({
      birth: { type: 'christening', date: '1729', year: 1729 },
      death: { type: 'burial', date: 'March 1755', year: 1755 },
    })
  })

  it('prefers a dated fallback to an undated birth or death', () => {
    const someone = person({
      events: [event('birth'), event('christening', '1752'), event('death'), event('cremation')],
    })
    expect(lifeEvents(someone)).toEqual({
      birth: { type: 'christening', date: '1752', year: 1752 },
      death: { type: 'death' },
    })
  })

  it('keeps a death with no date, so the person is known to have died', () => {
    expect(lifeEvents(person({ events: [event('death')] }))).toEqual({ death: { type: 'death' } })
  })

  it('takes the first birth when there are several', () => {
    const someone = person({ events: [event('birth', '1760'), event('birth', '1761')] })
    expect(lifeEvents(someone).birth?.year).toBe(1760)
  })

  it('gives a date shown as written but not sorted, with no year', () => {
    const zoe = person({ events: [event('birth', '@#DFRENCH R@ 12 BRUM 2')] })
    expect(lifeEvents(zoe)).toEqual({
      birth: { type: 'birth', date: '12 Brumaire year 2 (French Republican)' },
    })
  })

  it('finds nothing for someone with no life events', () => {
    expect(lifeEvents(person({ events: [event('residence', '1790')] }))).toEqual({})
  })
})

describe('toTreeGraph', () => {
  const charity = person({
    names: [
      { type: 'birth', given: 'Charity', surname: 'Bramblewick' },
      { type: 'married', given: 'Charity', surname: 'Quillfeather' },
    ],
    events: [event('birth', 'BET 1727 AND 1730'), event('death', '1755')],
    notes: ['A long note that the graph leaves out'],
    gedcomId: 'I7',
  })
  const nathaniel = person({
    sex: 'male',
    names: [{ given: 'Nathaniel', surname: 'Quillfeather' }],
    events: [event('birth', '12 APR 1725')],
  })
  const silas = person({ sex: 'male', names: [{ given: 'Silas', surname: 'Quillfeather' }] })
  const unnamed = person({ sex: 'unknown' })
  const family: Family = {
    id: randomUUID(),
    partners: [nathaniel.id, charity.id],
    children: [
      { personId: silas.id },
      { personId: unnamed.id, relationships: { [nathaniel.id]: 'adopted' } },
    ],
    events: [{ type: 'marriage', date: parseDate('1750').date }],
    notes: ['Left out too'],
    version: 3,
  }
  const graph = toTreeGraph(7, [charity, nathaniel, silas, unnamed], [family])

  it('gives each person their ID, sex, display name, other names and life events', () => {
    expect(graph.people[0]).toEqual({
      id: charity.id,
      sex: 'female',
      name: 'Charity Bramblewick',
      otherNames: ['Charity Quillfeather'],
      birth: {
        type: 'birth',
        date: 'between 1727 and 1730',
        year: 1727,
        qualifier: 'between',
        endYear: 1730,
      },
      death: { type: 'death', date: '1755', year: 1755 },
    })
    expect(graph.people[1]).toEqual({
      id: nathaniel.id,
      sex: 'male',
      name: 'Nathaniel Quillfeather',
      birth: { type: 'birth', date: '12 April 1725', year: 1725 },
    })
  })

  it('gives someone with no recorded name an empty name', () => {
    expect(graph.people[3]).toEqual({ id: unnamed.id, sex: 'unknown', name: '' })
  })

  it('leaves out other names that read the same as the first', () => {
    const repeated = person({
      names: [
        { type: 'birth', given: 'Ada', surname: 'Fernsby' },
        { type: 'aka', given: 'Ada', surname: 'Fernsby' },
        { nickname: 'Addie' },
      ],
    })
    expect(toTreeGraph(0, [repeated], []).people[0]?.otherNames).toEqual(['Addie'])
  })

  it('gives each family its partners, children with relationships, and marriage year only', () => {
    expect(graph.families).toEqual([
      {
        id: family.id,
        year: 1750,
        partners: [nathaniel.id, charity.id],
        children: [
          { personId: silas.id },
          { personId: unnamed.id, relationships: { [nathaniel.id]: 'adopted' } },
        ],
      },
    ])
  })

  // The tree view orders someone's partners by marriage year, then file order (#84).
  describe("a family's marriage year", () => {
    const familyWith = (events: Family['events']): Family => ({
      id: randomUUID(),
      partners: [],
      children: [],
      ...(events && { events }),
      version: 1,
    })
    const yearOf = (events: Family['events']) =>
      toTreeGraph(0, [], [familyWith(events)]).families[0]

    it('is the year of the first marriage with a date that sorts', () => {
      const family = yearOf([
        { type: 'engagement', date: parseDate('1749').date },
        { type: 'marriage' },
        { type: 'marriage', date: parseDate('ABT 1751').date },
        { type: 'marriage', date: parseDate('1760').date },
      ])
      expect(family?.year).toBe(1751)
    })

    it.each([
      ['no events', undefined],
      ['an engagement only', [{ type: 'engagement' as const, date: parseDate('1749').date }]],
      ['a marriage with no date', [{ type: 'marriage' as const }]],
      [
        'a marriage dated in words',
        [{ type: 'marriage' as const, date: parseDate('(in spring)').date }],
      ],
    ])('is left out for %s', (_, events) => {
      expect(yearOf(events)).not.toHaveProperty('year')
    })
  })

  it('lists families in file order: by the number in the GEDCOM ID, then those added since', () => {
    const at = (gedcomId?: string): Family => ({
      id: randomUUID(),
      ...(gedcomId !== undefined && { gedcomId }),
      partners: [],
      children: [],
      version: 1,
    })
    const added = at()
    const families = [at('F10'), added, at('F2'), at('F1')]
    const listed = toTreeGraph(0, [], families).families.map((each) => each.id)
    expect(listed).toEqual([families[3]?.id, families[2]?.id, families[0]?.id, added.id])
  })

  it('carries the tree version', () => {
    expect(graph.treeVersion).toBe(7)
  })

  it('matches its schema, which the web app checks responses with', () => {
    expect(treeGraphSchema.parse(JSON.parse(JSON.stringify(graph)))).toEqual(graph)
  })

  it('feeds buildFamilyGraph directly', () => {
    const parsed: TreeGraph = treeGraphSchema.parse(JSON.parse(JSON.stringify(graph)))
    const family = buildFamilyGraph(parsed.people, parsed.families)
    expect(family.parents(unnamed.id)).toEqual([
      { personId: nathaniel.id, familyId: graph.families[0]?.id, relationship: 'adopted' },
      { personId: charity.id, familyId: graph.families[0]?.id, relationship: 'birth' },
    ])
  })
})

it("gives the file of a person's main photo, and nothing for someone without one (#240)", () => {
  const [fileId, mediaId] = [randomUUID(), randomUUID()]
  const ada = person({ mainPhoto: { fileId, size: 30_000, mediaId }, media: [mediaId] })
  const graph = toTreeGraph(1, [ada, person()], [])
  expect(graph.people[0]).toEqual({ id: ada.id, sex: 'female', name: '', mainPhoto: fileId })
  expect(graph.people[1]).not.toHaveProperty('mainPhoto')
  expect(treeGraphSchema.parse(graph)).toEqual(graph)
})
