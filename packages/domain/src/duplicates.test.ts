import { beforeAll, describe, expect, it } from 'vitest'
import { findDuplicates, matchFamilies, matchPeople, matchSources } from './duplicates.ts'
import type { PersonMatch } from './duplicates.ts'
import {
  book,
  couple,
  name,
  namedTree,
  retyped,
  someone,
  type Facts,
  type Records,
} from './duplicates.test-data.ts'
import type { Family, Name, Person } from './records.ts'

const tree = (people: Person[], ...families: Family[]): Records => ({ people, families })

type Named = string | (string | Name)[]

/** How two people with no relatives match, or undefined when they don't. */
function compare(
  [firstName, first = {}]: [Named, Facts?],
  [secondName, second = {}]: [Named, Facts?],
): PersonMatch | undefined {
  const a = tree([someone('a', firstName, first)])
  const b = tree([someone('b', secondName, second)])
  const [match] = matchPeople(a, b)
  // Which side is which never changes the answer.
  const [reverse] = matchPeople(b, a)
  expect(reverse && { ...reverse, a: reverse.b, b: reverse.a }).toEqual(match)
  return match
}

const pairs = (matches: PersonMatch[]) => matches.map(({ a, b }) => `${a}=${b}`).sort()

const EXACT: Facts = { sex: 'female', born: '3 MAY 1850' }

describe('names', () => {
  it('ignores accents, case and punctuation', () => {
    const match = compare(['Zoë /O’Larkspur/', EXACT], ['ZOE /OLARKSPUR/', EXACT])
    expect(match?.band).toBe('likely')
    expect(match?.reasons).toEqual(['same_name', 'same_birth_date'])
  })

  it('finds a surname spelled another way, with a lower score', () => {
    const same = compare(['Ada /Larkspur/', EXACT], ['Ada /Larkspur/', EXACT])
    const variant = compare(['Ada /Larkspur/', EXACT], ['Ada /Larkspurre/', EXACT])
    expect(variant?.reasons).toContain('similar_surname')
    expect(variant?.score).toBeLessThan(same?.score ?? 0)
  })

  it('finds a given name spelled another way', () => {
    const match = compare(['Catherine /Fern/', EXACT], ['Kathryn /Fern/', EXACT])
    expect(match?.reasons).toContain('similar_given_name')
  })

  it('reads a surname with or without its prefix', () => {
    const prefixed = name('Ada /Larkspur/', { surnamePrefix: 'de' })
    expect(compare([[prefixed], EXACT], ['Ada /Larkspur/', EXACT])?.reasons).toContain('same_name')
    expect(compare([[prefixed], EXACT], ['Ada /de Larkspur/', EXACT])?.reasons).toContain(
      'same_name',
    )
  })

  it('finds a married surname among the other names', () => {
    const match = compare(
      [['Ada /Fern/', name('Ada /Ash/', { type: 'married' })], EXACT],
      ['Ada /Ash/', EXACT],
    )
    expect(match?.reasons).toContain('same_other_surname')
    expect(match?.band).toBe('possible')
  })

  it('knows common nicknames', () => {
    expect(compare(['Elizabeth /Fern/', EXACT], ['Betty /Fern/', EXACT])?.reasons).toContain(
      'nickname',
    )
    expect(
      compare(['Bill /Fern/', { born: '1850' }], ['Will /Fern/', { born: '1850' }]),
    ).toBeDefined()
  })

  it('doesn’t take two names for one because they share a nickname', () => {
    // Both can be "Bert".
    expect(compare(['Albert /Fern/', EXACT], ['Robert /Fern/', EXACT])).toBeUndefined()
  })

  it('uses a nickname that was recorded', () => {
    const recorded = name('Elizabeth /Fern/', { nickname: 'Daisy' })
    expect(compare([[recorded], EXACT], ['Daisy /Fern/', EXACT])?.reasons).toContain('nickname')
  })

  it('matches an initial to a name, less surely than the whole name', () => {
    const initial = compare(['A. /Fern/', EXACT], ['Ada /Fern/', EXACT])
    expect(initial?.reasons).toContain('initial')
    expect(initial?.band).toBe('possible')
    expect(compare(['B. /Fern/', EXACT], ['Ada /Fern/', EXACT])).toBeUndefined()
  })

  it('accepts a missing middle name, and counts a different one against', () => {
    const missing = compare(['Ada Mary /Fern/', EXACT], ['Ada /Fern/', EXACT])
    const initial = compare(['Ada Mary /Fern/', EXACT], ['Ada M. /Fern/', EXACT])
    const different = compare(['Ada Mary /Fern/', EXACT], ['Ada Rose /Fern/', EXACT])
    expect(missing?.reasons).toContain('similar_given_name')
    expect(initial?.reasons).toContain('similar_given_name')
    expect(different?.reasons).toContain('different_middle_name')
    expect(different?.score).toBeLessThan(missing?.score ?? 0)
  })

  it('never matches given names with nothing in common', () => {
    expect(compare(['Ada /Fern/', EXACT], ['Rose /Fern/', EXACT])).toBeUndefined()
  })

  it('doesn’t suggest a match on a name alone', () => {
    expect(compare(['Ada /Fern/'], ['Ada /Fern/'])).toBeUndefined()
  })

  it('matches names that aren’t in Latin letters', () => {
    const match = compare(['Ада /Папоротник/', EXACT], ['АДА /папоротник/', EXACT])
    expect(match?.reasons).toContain('same_name')
  })

  it('counts "Jr." against "Sr."', () => {
    const senior = name('John /Fern/', { suffix: 'Sr.' })
    const junior = name('John /Fern/', { suffix: 'junior' })
    const match = compare([[senior], { born: '1850' }], [[junior], { born: '1850' }])
    expect(match?.reasons).toContain('different_suffix')
    expect(match?.band).toBe('possible')
  })

  it('compares people with no names only by permanent ID', () => {
    expect(compare([[], EXACT], [[], EXACT])).toBeUndefined()
    expect(compare([[], EXACT], ['Ada /Fern/', EXACT])).toBeUndefined()
    const unnamed = tree([someone('same', [])])
    expect(matchPeople(unnamed, unnamed)).toEqual([
      { a: 'same', b: 'same', score: 100, band: 'sure', reasons: ['same_permanent_id'] },
    ])
  })
})

describe('sex', () => {
  it('never matches a man to a woman', () => {
    expect(
      compare(
        ['Frances /Fern/', { ...EXACT, sex: 'male' }],
        ['Frances /Fern/', { ...EXACT, sex: 'female' }],
      ),
    ).toBeUndefined()
  })

  it.each(['unknown', 'other'] as const)('lets %s match either', (sex) => {
    expect(compare(['Ada /Fern/', { ...EXACT, sex }], ['Ada /Fern/', EXACT])).toBeDefined()
  })
})

describe('dates', () => {
  const born = (first: string, second: string) =>
    compare(['Ada /Fern/', { born: first }], ['Ada /Fern/', { born: second }])

  it.each([
    ['3 MAY 1850', '3 MAY 1850', 'same_birth_date'],
    ['3 MAY 1850', '1850', 'same_birth_year'],
    ['MAY 1850', '9 OCT 1850', 'same_birth_year'],
    ['ABT 1850', '1852', 'similar_birth_date'],
    ['BET 1849 AND 1851', '3 MAY 1850', 'similar_birth_date'],
    ['BET 1849 AND 1851', 'ABT 1853', 'similar_birth_date'],
    ['1850', '1851', 'close_birth_date'],
    ['3 MAY 1850', '3 MAY 1851', 'close_birth_date'],
  ])('%s and %s: %s', (first, second, reason) => {
    expect(born(first, second)?.reasons).toEqual(['same_name', reason])
  })

  it('scores the same day above the same year, and that above "about"', () => {
    const scores = [
      born('3 MAY 1850', '3 MAY 1850'),
      born('1850', '3 MAY 1850'),
      born('ABT 1850', '1850'),
    ].map((match) => match?.score ?? 0)
    expect(scores).toEqual([...scores].sort((x, y) => y - x))
    expect(new Set(scores).size).toBe(3)
  })

  it('finds births a year apart, more strongly when something else agrees', () => {
    const match = compare(
      ['Ada /Fern/', { born: '1850', bornAt: 'Wexcombe', died: '1920' }],
      ['Ada /Fern/', { born: '1851', bornAt: 'Wexcombe', died: '1920' }],
    )
    expect(match?.reasons).toContain('close_birth_date')
    expect(match?.score).toBeGreaterThan(born('1850', '1851')?.score ?? 100)
  })

  it.each([
    ['births more than two years apart', { born: '3 MAY 1850' }, { born: '4 MAY 1852' }],
    ['a year outside "about"', { born: 'ABT 1850' }, { born: '1860' }],
    ['a year outside a range', { born: 'BET 1840 AND 1845' }, { born: '1849' }],
    ['a birth after "before"', { born: 'BEF 1850' }, { born: '1855' }],
    ['deaths more than two years apart', { died: '1900' }, { died: '1910' }],
    ['a death before the other’s birth', { died: '1850' }, { born: '1852' }],
    ['a baptism well before the other’s birth', { baptised: '1850' }, { born: '1855' }],
    ['a burial well before the other’s death', { buried: '1900' }, { died: '1905' }],
  ])('never matches %s', (_, first, second) => {
    // Everything else about them is the same.
    const shared = { bornAt: 'Wexcombe', diedAt: 'Wexcombe', baptisedAt: 'Wexcombe' }
    expect(
      compare(
        ['Ada Mary /Fern/', { ...shared, ...first }],
        ['Ada Mary /Fern/', { ...shared, ...second }],
      ),
    ).toBeUndefined()
  })

  it('compares a baptism with a birth, and a burial with a death', () => {
    const match = compare(
      ['Ada /Fern/', { baptised: '9 MAY 1850', buried: '4 JAN 1920' }],
      ['Ada /Fern/', { born: '3 MAY 1850', died: '1 JAN 1920' }],
    )
    expect(match?.reasons).toEqual(['same_name', 'similar_birth_date', 'similar_death_date'])
  })

  it('uses baptism, death and burial dates of their own', () => {
    const facts = { baptised: '9 MAY 1850', died: '1 JAN 1920', buried: '4 JAN 1920' }
    expect(compare(['Ada /Fern/', facts], ['Ada /Fern/', facts])?.reasons).toEqual([
      'same_name',
      'same_baptism_date',
      'same_death_date',
      'same_burial_date',
    ])
  })

  it('takes "before" and a date it can’t read as neither for nor against', () => {
    const at = { bornAt: 'Wexcombe' }
    for (const date of ['BEF 1900', '(in the hard winter)']) {
      const match = compare(
        ['Ada /Fern/', { ...at, born: date }],
        ['Ada /Fern/', { ...at, born: '1850' }],
      )
      expect(match?.reasons).toEqual(['same_name', 'same_birth_place'])
    }
  })

  it('compares dates across the Julian and Gregorian calendars', () => {
    expect(born('@#DJULIAN@ 3 MAY 1750', '14 MAY 1750')?.reasons).toContain('same_birth_date')
  })
})

describe('places', () => {
  const at = (first: string, second: string) =>
    compare(
      ['Ada /Fern/', { ...EXACT, bornAt: first }],
      ['Ada /Fern/', { ...EXACT, bornAt: second }],
    )

  it('ignores accents, case and punctuation, and how much of the address is given', () => {
    expect(at('Wéxcombe, Dunmere', 'wexcombe dunmere')?.reasons).toContain('same_birth_place')
    expect(at('Wexcombe', 'Wexcombe, Dunmere')?.reasons).toContain('same_birth_place')
    expect(at('Dunmere', 'Wexcombe, Dunmere')?.reasons).toContain('same_birth_place')
  })

  it('lowers the score when they differ', () => {
    const different = at('Wexcombe, Dunmere', 'Applecross, Dunmere')
    expect(different?.reasons).toContain('different_birth_place')
    expect(different?.score).toBeLessThan(at('Wexcombe', 'Wexcombe')?.score ?? 0)
    // "Likely" needs nothing against.
    expect(different?.band).toBe('possible')
  })
})

describe('relatives', () => {
  const ada = (id: string, facts: Facts = { sex: 'female', born: '1850' }) =>
    someone(id, 'Ada /Fern/', facts)
  /** Ada with parents, a partner and a child, any of whom may be left out. */
  function household(
    side: string,
    { father, mother, partner, child }: Partial<Record<string, string>>,
    facts?: Facts,
  ): Records {
    const id = (who: string) => `${side}-${who}`
    const people = [ada(id('ada'), facts)]
    const add = (who: string, named: string | undefined, sex: Person['sex']) => {
      if (named === undefined) return []
      people.push(someone(id(who), named, { sex }))
      return [id(who)]
    }
    const parents = [...add('father', father, 'male'), ...add('mother', mother, 'female')]
    const own = [id('ada'), ...add('partner', partner, 'male')]
    return tree(
      people,
      couple(id('F1'), parents, id('ada')),
      couple(id('F2'), own, ...add('child', child, 'unknown')),
    )
  }
  const adas = (a: Records, b: Records) =>
    matchPeople(a, b).find((match) => match.a === 'a-ada' && match.b === 'b-ada')

  const alone = adas(household('a', {}), household('b', {}))

  it.each([
    ['father', 'Tom /Fern/', 'Thomas /Fern/'],
    ['mother', 'Rose /Ash/', 'Rose /Ash/'],
    ['partner', 'Hugh /Reed/', 'Hugh /Reid/'],
    ['child', 'Lucy /Reed/', 'Lucy /Reed/'],
  ])('a matching %s raises the score', (who, first, second) => {
    const match = adas(household('a', { [who]: first }), household('b', { [who]: second }))
    expect(match?.reasons).toContain(`same_${who}`)
    expect(match?.score).toBeGreaterThan(alone?.score ?? 100)
  })

  it.each([
    ['father', 'Thomas /Fern/', 'Hugh /Fern/'],
    ['mother', 'Rose /Ash/', 'Lucy /Oak/'],
    ['partner', 'Hugh /Reed/', 'Peter /Moss/'],
    ['child', 'Lucy /Reed/', 'Emma /Reed/'],
  ])('a clearly different %s lowers it', (who, first, second) => {
    const exact: Facts = { sex: 'female', born: '3 MAY 1850' }
    const match = adas(
      household('a', { [who]: first }, exact),
      household('b', { [who]: second }, exact),
    )
    expect(match?.reasons).toContain(`different_${who}`)
    expect(match?.score).toBeLessThan(75)
    expect(match?.band).toBe('possible')
  })

  it('a relative only one side knows changes nothing', () => {
    expect(adas(household('a', { father: 'Thomas /Fern/' }), household('b', {}))).toEqual(alone)
  })

  it('a mother recorded under her married surname isn’t a different mother', () => {
    const match = adas(
      household('a', { mother: 'Rose /Ash/' }),
      household('b', { mother: 'Rose /Fern/' }),
    )
    expect(match?.reasons).not.toContain('different_mother')
  })

  it('takes one matching child of several as a match', () => {
    const first = household('a', { child: 'Lucy /Reed/' })
    const second = household('b', { child: 'Emma /Reed/' })
    second.people.push(someone('b-other', 'Lucy /Reed/'))
    second.families.push(couple('b-F3', ['b-ada'], 'b-other'))
    expect(adas(first, second)?.reasons).toContain('same_child')
    expect(adas(first, second)?.reasons).not.toContain('different_child')
  })

  it('leaves step and foster parents out', () => {
    const first = household('a', { father: 'Thomas /Fern/' })
    const second = household('b', { father: 'Hugh /Oak/' })
    for (const family of second.families) {
      for (const child of family.children) child.relationships = { 'b-father': 'step' }
    }
    expect(adas(first, second)?.reasons).not.toContain('different_father')
  })
})

describe('people easily confused', () => {
  const family = (side: string, sonFacts: Facts = {}, fatherFacts: Facts = {}) =>
    tree(
      [
        someone(`${side}-father`, 'John /Fern/', { sex: 'male', ...fatherFacts }),
        someone(`${side}-mother`, 'Rose /Ash/', { sex: 'female' }),
        someone(`${side}-son`, 'John /Fern/', { sex: 'male', ...sonFacts }),
      ],
      couple(`${side}-F1`, [`${side}-father`, `${side}-mother`], `${side}-son`),
    )

  it('doesn’t match a father and son of the same name in one tree', () => {
    expect(findDuplicates(family('a'))).toEqual([])
    // Not even with everything recorded the same by mistake.
    const same = { born: '3 MAY 1850', bornAt: 'Wexcombe' }
    expect(findDuplicates(family('a', same, same))).toEqual([])
  })

  it('doesn’t match a grandfather and grandson, or a couple, in one tree', () => {
    const facts = { born: '1850', bornAt: 'Wexcombe' }
    const records = tree(
      [
        someone('grandfather', 'John /Fern/', facts),
        someone('father', 'Hugh /Fern/'),
        someone('grandson', 'John /Fern/', facts),
        someone('one', 'Robin /Oak/', facts),
        someone('other', 'Robin /Oak/', facts),
      ],
      couple('F1', ['grandfather'], 'father'),
      couple('F2', ['father'], 'grandson'),
      couple('F3', ['one', 'other']),
    )
    expect(findDuplicates(records)).toEqual([])
  })

  it.each([
    ['undated', {}, {}],
    ['born in the same place', { bornAt: 'Wexcombe' }, { bornAt: 'Wexcombe' }],
    ['dated', { born: '1880' }, { born: '1850' }],
  ])('tells father from son between a file and a tree: %s', (_, son, father) => {
    const matches = matchPeople(family('a', son, father), family('b', son, father))
    expect(pairs(matches)).toEqual(['a-father=b-father', 'a-mother=b-mother', 'a-son=b-son'])
  })

  it('doesn’t match twins, who share everything but their given name', () => {
    const twin: Facts = { born: '3 MAY 1850', bornAt: 'Wexcombe', baptised: '9 MAY 1850' }
    const twins = (side: string) =>
      tree(
        [
          someone(`${side}-father`, 'Thomas /Fern/', { sex: 'male' }),
          someone(`${side}-ada`, 'Ada /Fern/', { ...twin, sex: 'female' }),
          someone(`${side}-rose`, 'Rose /Fern/', { ...twin, sex: 'female' }),
        ],
        couple(`${side}-F1`, [`${side}-father`], `${side}-ada`, `${side}-rose`),
      )
    expect(findDuplicates(twins('a'))).toEqual([])
    const between = pairs(matchPeople(twins('a'), twins('b')))
    expect(between).toContain('a-ada=b-ada')
    expect(between).toContain('a-rose=b-rose')
    expect(between).not.toContain('a-ada=b-rose')
    expect(between).not.toContain('a-rose=b-ada')
  })

  it('doesn’t match a child named after a brother or sister who had died', () => {
    const records = tree(
      [
        someone('father', 'Thomas /Fern/', { sex: 'male' }),
        someone('mother', 'Rose /Ash/', { sex: 'female' }),
        someone('first', 'Ada /Fern/', { born: '3 MAY 1850', died: '1 JAN 1851' }),
        someone('second', 'Ada /Fern/', { born: '4 DEC 1851' }),
      ],
      couple('F1', ['father', 'mother'], 'first', 'second'),
    )
    expect(findDuplicates(records)).toEqual([])
  })

  it('doesn’t match cousins with the same name and different parents', () => {
    const records = tree(
      [
        someone('uncle', 'Thomas /Fern/', { sex: 'male' }),
        someone('aunt', 'Rose /Ash/', { sex: 'female' }),
        someone('father', 'Hugh /Fern/', { sex: 'male' }),
        someone('mother', 'Lucy /Oak/', { sex: 'female' }),
        someone('one', 'Ada /Fern/', { born: '1850' }),
        someone('other', 'Ada /Fern/', { born: '1850' }),
      ],
      couple('F1', ['uncle', 'aunt'], 'one'),
      couple('F2', ['father', 'mother'], 'other'),
    )
    expect(findDuplicates(records)).toEqual([])
  })
})

describe('bands', () => {
  const withFather = (side: string, named: string, facts: Facts = EXACT) =>
    tree(
      [
        someone(`${side}-father`, 'Thomas /Fern/', { sex: 'male' }),
        someone(`${side}-ada`, named, facts),
      ],
      couple(`${side}-F1`, [`${side}-father`], `${side}-ada`),
    )
  const band = (named: string, facts?: Facts) =>
    matchPeople(withFather('a', 'Ada /Fern/'), withFather('b', named, facts)).find(
      (match) => match.a === 'a-ada',
    )?.band

  it('is sure of the same name, sex and exact birth date with a matching parent', () => {
    expect(band('Ada /Fern/')).toBe('sure')
  })

  it.each([
    ['a different spelling', 'Ada /Ferne/', EXACT],
    ['only the year of birth', 'Ada /Fern/', { ...EXACT, born: '1850' }],
    ['the sex unknown', 'Ada /Fern/', { ...EXACT, sex: 'unknown' as const }],
  ])('is only likely with %s', (_, named, facts) => {
    expect(band(named, facts)).toBe('likely')
  })

  it('isn’t sure without a matching parent or partner', () => {
    expect(compare(['Ada /Fern/', EXACT], ['Ada /Fern/', EXACT])?.band).toBe('likely')
  })

  it('isn’t sure or likely with anything against', () => {
    const first = withFather('a', 'Ada /Fern/', { ...EXACT, bornAt: 'Wexcombe' })
    const second = withFather('b', 'Ada /Fern/', { ...EXACT, bornAt: 'Applecross' })
    const match = matchPeople(first, second).find(({ a }) => a === 'a-ada')
    expect(match?.score).toBeGreaterThan(75)
    expect(match?.band).toBe('possible')
  })

  it('lists the best matches first', () => {
    const file = tree([someone('a', 'Ada /Fern/', EXACT)])
    const known = tree([
      someone('year', 'Ada /Fern/', { born: '1850' }),
      someone('day', 'Ada /Fern/', EXACT),
      someone('initial', 'A. /Fern/', { born: '3 MAY 1850' }),
    ])
    expect(matchPeople(file, known).map(({ b }) => b)[0]).toBe('day')
    const scores = matchPeople(file, known).map(({ score }) => score)
    expect(scores).toEqual([...scores].sort((x, y) => y - x))
  })
})

describe('permanent IDs', () => {
  const ID = '0b7ec1d2-93a4-4c5e-8f60-718293a4b5c6'
  const uid = (value: string, tag = '_UID') => [{ tag, value, children: [] }]

  it('is always sure of the same ID, whatever else differs', () => {
    const match = matchPeople(
      tree([someone(ID, 'Ada /Fern/', { sex: 'female', born: '1850' })]),
      tree([someone(ID, 'Hugh /Oak/', { sex: 'male', born: '1700' })]),
    )
    expect(match).toEqual([
      { a: ID, b: ID, score: 100, band: 'sure', reasons: ['same_permanent_id'] },
    ])
  })

  it.each([
    ['another program’s ID', '00112233445566778899AABBCCDDEEFF', '_UID'],
    ['one with a checksum', '00112233445566778899AABBCCDDEEFF1234', '_UID'],
    ['one with hyphens', '{00112233-4455-6677-8899-aabbccddeeff}', 'UID'],
  ])('compares %s, kept raw', (_, value, tag) => {
    const matches = matchPeople(
      tree([someone('a', 'Ada /Fern/', { raw: uid(value, tag) })]),
      tree([
        someone('b', 'Ada /Ash/', { raw: uid('00112233445566778899aabbccddeeff') }),
        someone('c', 'Ada /Oak/', { raw: uid('ffeeddccbbaa99887766554433221100') }),
      ]),
    )
    expect(matches.map(({ b, band }) => [b, band])).toEqual([['b', 'sure']])
  })

  it('compares a kept ID with a record’s own', () => {
    const kept = someone('a', 'Ada /Fern/', { raw: uid(ID.replaceAll('-', '').toUpperCase()) })
    expect(matchPeople(tree([kept]), tree([someone(ID, 'Rose /Ash/')]))[0]?.band).toBe('sure')
  })

  it.each([
    ['blank', '00000000000000000000000000000000'],
    ['unreadable', 'none'],
  ])('ignores %s IDs', (_, value) => {
    const records = tree([
      someone('a', 'Ada /Fern/', { raw: uid(value) }),
      someone('b', 'Rose /Ash/', { raw: uid(value) }),
    ])
    expect(findDuplicates(records)).toEqual([])
  })

  it('ignores an ID that a faulty program gave to everyone', () => {
    const everyone = Array.from({ length: 50 }, (_, n) =>
      someone(`P${String(n)}`, `Ada /Fern${String(n)}/`, {
        raw: uid('00112233445566778899aabbccddeeff'),
      }),
    )
    expect(findDuplicates(tree(everyone))).toEqual([])
  })

  it('finds two records with one ID in a tree, but never a parent and child', () => {
    const raw = uid('00112233445566778899aabbccddeeff')
    const people = [someone('a', 'Ada /Fern/', { raw }), someone('b', 'Rose /Ash/', { raw })]
    expect(findDuplicates(tree(people))).toHaveLength(1)
    expect(findDuplicates(tree(people, couple('F1', ['a'], 'b')))).toEqual([])
  })

  it('looks no further for people matched by ID', () => {
    // The tree has a second Ada; the file's Ada is already known to be the first.
    const file = tree([someone(ID, 'Ada /Fern/', EXACT)])
    const known = tree([someone(ID, 'Ada /Fern/', EXACT), someone('b', 'Ada /Fern/', EXACT)])
    expect(pairs(matchPeople(file, known))).toEqual([`${ID}=${ID}`])
    expect(findDuplicates(known)).toHaveLength(1)
  })
})

describe('one tree', () => {
  it('gives each pair once, with the IDs in order, and nobody with themselves', () => {
    const records = tree([someone('b', 'Ada /Fern/', EXACT), someone('a', 'Ada /Fern/', EXACT)])
    expect(findDuplicates(records).map(({ a, b }) => [a, b])).toEqual([['a', 'b']])
  })

  it('finds a man entered twice as the husband of one woman', () => {
    const records = tree(
      [
        someone('one', 'Hugh /Reed/', { sex: 'male', born: 'ABT 1850' }),
        someone('two', 'Hugh /Reid/', { sex: 'male', born: '1851' }),
        someone('wife', 'Ada /Fern/', { sex: 'female' }),
      ],
      couple('F1', ['one', 'wife']),
      couple('F2', ['two', 'wife']),
    )
    const [match] = findDuplicates(records)
    expect(match).toMatchObject({ a: 'one', b: 'two' })
    expect(match?.reasons).toContain('same_partner')
  })

  it('copes with empty trees, links to missing people and family loops', () => {
    expect(findDuplicates(tree([]))).toEqual([])
    const facts = { born: '1850', bornAt: 'Wexcombe' }
    const loop = tree(
      [someone('a', 'Ada /Fern/', facts), someone('b', 'Ada /Fern/', facts)],
      couple('F1', ['a', 'missing'], 'b', 'gone'),
      couple('F2', ['b'], 'a'),
    )
    expect(findDuplicates(loop)).toEqual([])
  })
})

describe('families', () => {
  const same = new Map([
    ['hugh', 'x-hugh'],
    ['ada', 'x-ada'],
    ['lucy', 'x-lucy'],
  ])

  it('match when both partners match, in either order', () => {
    expect(
      matchFamilies(
        [couple('F1', ['hugh', 'ada'], 'lucy'), couple('F2', ['hugh', 'rose'])],
        [couple('X1', ['x-ada', 'x-hugh']), couple('X2', ['x-hugh', 'x-emma'])],
        same,
      ),
    ).toEqual([{ a: 'F1', b: 'X1' }])
  })

  it('match on one parent only with a child in common', () => {
    const file = [couple('F1', ['hugh'], 'lucy')]
    expect(matchFamilies(file, [couple('X1', ['x-hugh'], 'x-lucy')], same)).toEqual([
      { a: 'F1', b: 'X1' },
    ])
    expect(matchFamilies(file, [couple('X1', ['x-hugh', 'x-ada'], 'x-lucy')], same)).toEqual([
      { a: 'F1', b: 'X1' },
    ])
    expect(matchFamilies(file, [couple('X1', ['x-hugh'], 'x-tom')], same)).toEqual([])
    expect(matchFamilies([couple('F1', [], 'lucy')], [couple('X1', [], 'x-lucy')], same)).toEqual(
      [],
    )
  })

  it('prefer the same permanent ID, then the most children in common', () => {
    const file = [couple('F1', ['hugh', 'ada'], 'lucy')]
    const plain = couple('X1', ['x-hugh', 'x-ada'])
    const withChild = couple('X2', ['x-hugh', 'x-ada'], 'x-lucy')
    const byId = couple('F1', ['x-hugh', 'x-ada'])
    expect(matchFamilies(file, [plain, withChild], same)).toEqual([{ a: 'F1', b: 'X2' }])
    expect(matchFamilies(file, [plain, withChild, byId], same)).toEqual([{ a: 'F1', b: 'F1' }])
  })
})

describe('sources', () => {
  const register = { author: 'St. Mary’s, Wexcombe', publication: 'Volume 2, 1850' }

  it('match on title, author and publication, ignoring accents, case and punctuation', () => {
    expect(
      matchSources(
        [book('S1', 'Parish Régister', register)],
        [
          book('X1', 'Parish register', { ...register, publication: 'Volume 3, 1870' }),
          book('X2', 'PARISH REGISTER', {
            author: 'St Marys Wexcombe',
            publication: 'volume 2 1850',
          }),
        ],
      ),
    ).toEqual([{ a: 'S1', b: 'X2' }])
  })

  it('don’t match when only one gives an author', () => {
    // They join without anyone reviewing them, so any doubt keeps them apart.
    expect(
      matchSources([book('S1', 'Parish register')], [book('X1', 'Parish register', register)]),
    ).toEqual([])
  })

  it('match on their permanent ID whatever they say', () => {
    const known = [book('X1', 'Census'), book('S1', 'Census of 1851')]
    expect(matchSources([book('S1', 'Census')], known)).toEqual([{ a: 'S1', b: 'S1' }])
  })
})

describe('10,000 people', () => {
  const SIZE = 10_000
  // It should take a second or two; CI machines are slower and busier.
  const LIMIT_MS = 5_000
  let known: Records
  let file: Records

  beforeAll(() => {
    known = namedTree(SIZE)
    file = retyped(known)
  })

  it('matches two sets in a few seconds, and finds nearly everyone', { timeout: 60_000 }, () => {
    const start = Date.now()
    const matches = matchPeople(file, known)
    const took = Date.now() - start

    const right = matches.filter(({ a, b }) => a === `x-${b}`)
    const wrong = matches.filter(({ a, b }) => a !== `x-${b}`)
    expect(right.length).toBeGreaterThan(SIZE * 0.95)
    // Sure matches can be accepted all at once (#202), so none may be wrong.
    expect(wrong.filter(({ band }) => band === 'sure')).toEqual([])
    expect(wrong.filter(({ band }) => band === 'likely').length).toBeLessThan(SIZE * 0.01)
    expect(wrong.length).toBeLessThan(SIZE * 0.2)
    expect(took).toBeLessThan(LIMIT_MS)
  })

  it('checks one tree against itself as quickly', { timeout: 60_000 }, () => {
    const start = Date.now()
    const matches = findDuplicates(known)
    expect(Date.now() - start).toBeLessThan(LIMIT_MS)
    // Nobody was entered twice, so whatever it finds is a false alarm.
    expect(matches.filter(({ band }) => band === 'sure')).toEqual([])
    expect(matches.length).toBeLessThan(SIZE * 0.1)
  })
})
