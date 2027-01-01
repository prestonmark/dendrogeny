import { describe, expect, it } from 'vitest'
import { MAX_CHANGES, parseChangesRequest } from './changes.ts'
import { parseDate } from './dates.ts'
import { matchPeople } from './duplicates.ts'
import { couple, name, someone, type Facts } from './duplicates.test-data.ts'
import {
  mergeConflicts,
  mergeFamilies,
  mergePeople,
  mergeProblem,
  mergeRequest,
  mergeSources,
  type MergeChoices,
} from './merge.ts'
import { MAX_MEDIA_PER_RECORD, type Family, type Person, type PersonEvent } from './records.ts'

// Merging two records of one person (ADR 0014, #201). Made-up people only.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
const KEPT = id(1)
const MERGED = id(2)
const ROSE = id(3)
const HUGH = id(4)
const LUCY = id(5)
const TOM = id(6)
const UNION = id(101)
const OTHER_UNION = id(102)
const SINGLE = id(103)
const REGISTER = id(201)
const CENSUS = id(202)
const [MILL, BRIDGE, WEDDING] = [id(301), id(302), id(303)]

const kept = (facts: Facts = {}, rest: Partial<Person> = {}): Person => ({
  ...someone(KEPT, 'Ada /Fern/', facts),
  ...rest,
  version: 4,
})
const merged = (facts: Facts = {}, rest: Partial<Person> = {}): Person => ({
  ...someone(MERGED, 'Ada /Fern/', facts),
  ...rest,
  version: 7,
})
const date = (text: string) => parseDate(text).date
const event = (type: PersonEvent['type'], rest: Omit<PersonEvent, 'type'> = {}): PersonEvent => ({
  type,
  ...rest,
})
/** The person merging gives, which must not depend on the records being changed in place. */
function merge(first: Person, second: Person, choices?: MergeChoices): Person {
  const before = JSON.stringify([first, second])
  const person = mergePeople(first, second, choices)
  expect(JSON.stringify([first, second])).toBe(before)
  return person
}

describe('mergePeople', () => {
  it('keeps the kept person’s ID, version and GEDCOM ID', () => {
    const person = merge(kept({}, { gedcomId: 'I1' }), merged({}, { gedcomId: 'I2' }))
    expect(person).toMatchObject({ id: KEPT, version: 4, gedcomId: 'I1' })
  })

  it('changes nothing but the kept raw ID when the other adds nothing', () => {
    const first = kept({ sex: 'female', born: '1850', bornAt: 'Wexcombe' })
    const { raw, ...rest } = merge(first, merged({ sex: 'female', born: '1850' }))
    expect(rest).toEqual(first)
    expect(raw).toHaveLength(1)
  })

  describe('names', () => {
    it('keeps the kept person’s first name first, and adds those it lacks', () => {
      const first = kept({}, { names: [name('Ada /Fern/')] })
      const second = merged(
        {},
        { names: [name('Ada /Ash/', { type: 'married' }), name('ADA /Fern/')] },
      )
      expect(merge(first, second).names).toEqual([
        name('Ada /Fern/'),
        name('Ada /Ash/', { type: 'married' }),
      ])
    })

    it('fills in what the same name lacks, and joins its notes and citations', () => {
      const cited = { citations: [{ sourceId: REGISTER }] }
      const first = kept({}, { names: [name('Zoë /Fern/', cited)] })
      const second = merged(
        {},
        {
          names: [
            name('Zoe /Fern/', {
              type: 'birth',
              nickname: 'Zo',
              notes: ['As baptised.'],
              citations: [{ sourceId: REGISTER }, { sourceId: CENSUS }],
            }),
          ],
        },
      )
      expect(merge(first, second).names).toEqual([
        name('Zoë /Fern/', {
          type: 'birth',
          nickname: 'Zo',
          notes: ['As baptised.'],
          citations: [{ sourceId: REGISTER }, { sourceId: CENSUS }],
        }),
      ])
    })

    it('keeps names apart when any part of them differs', () => {
      const first = kept({}, { names: [name('Ada /Fern/', { nickname: 'Addie' })] })
      const second = merged({}, { names: [name('Ada /Fern/', { nickname: 'Dot' })] })
      expect(merge(first, second).names).toHaveLength(2)
    })

    it('takes the names of the other when the kept person has none', () => {
      expect(merge(kept({}, { names: [] }), merged()).names).toEqual([name('Ada /Fern/')])
    })
  })

  describe('birth and death', () => {
    it('joins births that agree, filling in what either lacks', () => {
      const first = kept({ born: '3 MAY 1850' })
      const second = merged(
        {},
        {
          events: [
            event('birth', {
              place: { name: 'Wexcombe' },
              notes: ['At home.'],
              citations: [{ sourceId: REGISTER }],
            }),
          ],
        },
      )
      expect(mergeConflicts(first, second)).toEqual([])
      expect(merge(first, second).events).toEqual([
        event('birth', {
          date: date('3 MAY 1850'),
          place: { name: 'Wexcombe' },
          notes: ['At home.'],
          citations: [{ sourceId: REGISTER }],
        }),
      ])
    })

    it.each([
      ['1850', '3 MAY 1850', '3 MAY 1850'],
      ['3 MAY 1850', 'ABT 1850', '3 MAY 1850'],
      ['ABT 1850', 'BET 1849 AND 1851', 'BET 1849 AND 1851'],
      ['BEF 1900', '1850', '1850'],
      ['1850', '1850', '1850'],
    ])('takes the more exact date: %s and %s give %s', (first, second, expected) => {
      const people = [kept({ born: first }), merged({ born: second })] as const
      expect(mergeConflicts(...people)).toEqual([])
      expect(merge(...people).events?.[0]?.date).toEqual(date(expected))
    })

    it('takes the more detailed of two names for one place', () => {
      const person = merge(kept({ diedAt: 'Wexcombe' }), merged({ diedAt: 'wexcombe, Dunmere' }))
      expect(person.events).toEqual([event('death', { place: { name: 'wexcombe, Dunmere' } })])
    })

    it.each<[string, Omit<PersonEvent, 'type'>, Omit<PersonEvent, 'type'>]>([
      ['dates', { date: date('1850') }, { date: date('1851') }],
      ['months of one year', { date: date('MAY 1850') }, { date: date('OCT 1850') }],
      ['places', { place: { name: 'Wexcombe' } }, { place: { name: 'Applecross' } }],
      ['a year and before it', { date: date('1850') }, { date: date('BEF 1850') }],
      ['ages', { age: '74y' }, { age: 'CHILD' }],
      ['causes', { cause: 'Fever' }, { cause: 'A fall' }],
      ['descriptions', { description: 'At sea' }, { description: 'At home' }],
      ['a date and one that can’t be read', { date: date('1850') }, { date: date('(harvest)') }],
    ])('finds %s that disagree', (_, first, second) => {
      const [birth, other] = [event('birth', first), event('birth', second)]
      const people = [kept({}, { events: [birth] }), merged({}, { events: [other] })] as const
      expect(mergeConflicts(...people)).toEqual([{ fact: 'birth', kept: birth, merged: other }])
      // The kept person's wins unless the other's is chosen, and only one birth is left.
      expect(merge(...people).events).toEqual([birth])
      expect(merge(...people, { birth: 'merged' }).events).toEqual([other])
    })

    it('finds a sex that disagrees, but not one that’s unknown', () => {
      const [he, she] = [kept({ sex: 'male' }), merged({ sex: 'female' })]
      expect(mergeConflicts(he, she)).toEqual([{ fact: 'sex', kept: 'male', merged: 'female' }])
      expect(merge(he, she).sex).toBe('male')
      expect(merge(he, she, { sex: 'merged' }).sex).toBe('female')

      expect(mergeConflicts(kept(), she)).toEqual([])
      expect(merge(kept(), she).sex).toBe('female')
    })

    it('chooses each fact on its own', () => {
      const people = [
        kept({ sex: 'male', born: '1850', died: '1900' }),
        merged({ sex: 'female', born: '1860', died: '1910' }),
      ] as const
      expect(mergeConflicts(...people).map(({ fact }) => fact)).toEqual(['sex', 'birth', 'death'])
      const person = merge(...people, { death: 'merged' })
      expect(person.sex).toBe('male')
      expect(person.events?.map((each) => each.date)).toEqual([date('1850'), date('1910')])
    })
  })

  describe('other events and facts', () => {
    const events = (first: PersonEvent[], second: PersonEvent[]) =>
      merge(kept({}, { events: first }), merged({}, { events: second })).events

    it('joins the same census, and adds another', () => {
      const census = (year: string, rest: Partial<PersonEvent> = {}) =>
        event('census', { date: date(year), ...rest })
      expect(
        events(
          [census('1851', { place: { name: 'Wexcombe' } })],
          [census('30 MAR 1851', { citations: [{ sourceId: CENSUS }] }), census('1861')],
        ),
      ).toEqual([
        census('30 MAR 1851', {
          place: { name: 'Wexcombe' },
          citations: [{ sourceId: CENSUS }],
        }),
        census('1861'),
      ])
    })

    it('doesn’t join events on too little', () => {
      // An undated residence and a dated one may be two different homes.
      const undated = event('residence', { place: { name: 'Wexcombe' } })
      const dated = event('residence', { date: date('1901') })
      expect(events([undated], [dated])).toEqual([undated, dated])
      // A period isn't one year of it.
      const years = event('residence', { date: date('FROM 1890 TO 1910') })
      expect(events([years], [dated])).toEqual([years, dated])
    })

    it('joins an event that only says it happened with one that says more', () => {
      const burial = event('burial', { date: date('1901'), place: { name: 'Wexcombe' } })
      expect(events([event('burial')], [burial])).toEqual([burial])
      expect(events([burial], [event('burial')])).toEqual([burial])
    })

    it('joins custom events only with the same label', () => {
      const custom = (label: string) => event('custom', { label, date: date('1870') })
      expect(events([custom('Apprenticeship')], [custom('apprenticeship')])).toHaveLength(1)
      expect(events([custom('Apprenticeship')], [custom('Emigrated')])).toHaveLength(2)
    })

    it('keeps two baptisms that disagree: unlike a birth, there can be two', () => {
      const first = event('baptism', { date: date('1850') })
      const second = event('baptism', { date: date('1870') })
      expect(events([first], [second])).toEqual([first, second])
      expect(mergeConflicts(kept({ baptised: '1850' }), merged({ baptised: '1870' }))).toEqual([])
    })

    it('joins facts with the same value, and adds others', () => {
      const person = merge(
        kept({}, { attributes: [{ type: 'occupation', value: 'Weaver' }] }),
        merged(
          {},
          {
            attributes: [
              { type: 'occupation', value: 'weaver', date: date('1881') },
              { type: 'occupation', value: 'Innkeeper' },
              { type: 'religion', value: 'Weaver' },
            ],
          },
        ),
      )
      expect(person.attributes).toEqual([
        { type: 'occupation', value: 'Weaver', date: date('1881') },
        { type: 'occupation', value: 'Innkeeper' },
        { type: 'religion', value: 'Weaver' },
      ])
    })
  })

  it('adds notes, citations and raw GEDCOM without exact repeats', () => {
    const raw = (value: string) => ({ tag: '_HAIR', value, children: [] })
    const page = { sourceId: REGISTER, page: 'Folio 2' }
    const person = merge(
      kept({}, { notes: ['A weaver.'], citations: [page], raw: [raw('Red')] }),
      merged(
        {},
        {
          notes: ['A weaver.', 'Moved to Wexcombe.'],
          citations: [{ ...page }, { sourceId: REGISTER, page: 'Folio 9' }],
          raw: [raw('Red'), raw('Grey')],
        },
      ),
    )
    expect(person.notes).toEqual(['A weaver.', 'Moved to Wexcombe.'])
    expect(person.citations).toEqual([page, { sourceId: REGISTER, page: 'Folio 9' }])
    expect(person.raw?.filter(({ tag }) => tag === '_HAIR')).toEqual([raw('Red'), raw('Grey')])
  })

  it('keeps the other’s permanent ID, so an older file still matches either record', () => {
    const person = merge(kept(), merged())
    const olderFile = {
      people: [kept(), merged({}, { names: [name('Rose /Oak/')] })],
      families: [],
    }
    const matches = matchPeople(olderFile, { people: [person], families: [] })
    expect(matches.map(({ a, b, band }) => [a, b, band])).toEqual([
      [KEPT, KEPT, 'sure'],
      [MERGED, KEPT, 'sure'],
    ])
  })
})

describe('mergeFamilies', () => {
  it('puts the children together once, keeping the first family’s relationships', () => {
    const first: Family = {
      ...couple(UNION, [HUGH, ROSE]),
      children: [{ personId: LUCY, relationships: { [HUGH]: 'adopted' } }],
    }
    const second: Family = {
      ...couple(OTHER_UNION, [ROSE, HUGH]),
      children: [
        { personId: LUCY, relationships: { [HUGH]: 'step', [ROSE]: 'foster' } },
        { personId: TOM, relationships: { [ROSE]: 'adopted' } },
      ],
    }
    expect(mergeFamilies(first, second)).toEqual({
      ...first,
      children: [
        { personId: LUCY, relationships: { [HUGH]: 'adopted', [ROSE]: 'foster' } },
        { personId: TOM, relationships: { [ROSE]: 'adopted' } },
      ],
    })
  })

  it('joins the same marriage, and keeps two that differ', () => {
    const wedding = (year: string, place?: string) => ({
      type: 'marriage' as const,
      date: date(year),
      ...(place !== undefined && { place: { name: place } }),
    })
    const first = { ...couple(UNION, [HUGH, ROSE]), events: [wedding('1872')], notes: ['One.'] }
    const second = {
      ...couple(OTHER_UNION, [HUGH, ROSE]),
      events: [wedding('4 JUN 1872', 'Wexcombe'), wedding('1890')],
      notes: ['Two.'],
      citations: [{ sourceId: REGISTER }],
    }
    expect(mergeFamilies(first, second)).toEqual({
      ...first,
      events: [wedding('4 JUN 1872', 'Wexcombe'), wedding('1890')],
      notes: ['One.', 'Two.'],
      citations: [{ sourceId: REGISTER }],
    })
  })
})

// Photos and documents (ADR 0015, #236).
describe('photos of two records', () => {
  it('keeps both people’s, the kept person’s first and none twice', () => {
    const person = merge(
      kept({}, { media: [MILL, BRIDGE] }),
      merged({}, { media: [BRIDGE, WEDDING] }),
    )
    expect(person.media).toEqual([MILL, BRIDGE, WEDDING])
  })

  it('takes the other’s when the kept person has none, and adds no empty list', () => {
    expect(merge(kept(), merged({}, { media: [MILL] })).media).toEqual([MILL])
    expect(merge(kept({}, { media: [MILL] }), merged()).media).toEqual([MILL])
    expect(merge(kept(), merged())).not.toHaveProperty('media')
  })

  it('keeps both families’ and both sources’ too', () => {
    const family = mergeFamilies(
      { ...couple(UNION, [HUGH, ROSE]), media: [MILL] },
      { ...couple(OTHER_UNION, [HUGH, ROSE]), media: [WEDDING, MILL] },
    )
    expect(family.media).toEqual([MILL, WEDDING])

    const register = { id: REGISTER, title: 'Register', version: 1 }
    const source = mergeSources(
      { ...register, media: [MILL] },
      { ...register, id: CENSUS, media: [BRIDGE] },
    )
    expect(source.media).toEqual([MILL, BRIDGE])
  })

  it('refuses a merge that would give a person, or a family joined, more than one can hold', () => {
    const photos = (from: number, count: number) =>
      Array.from({ length: count }, (_, n) => id(from + n))
    const half = MAX_MEDIA_PER_RECORD / 2
    const own = photos(1000, half)
    const request = (theirs: string[]) =>
      mergeRequest({
        kept: kept({}, { media: own }),
        merged: merged({}, { media: theirs }),
        families: [],
      })
    expect(request(photos(2000, half)).ok).toBe(true)
    expect(request(photos(2000, half + 1))).toEqual({ ok: false, reason: 'too_many_photos' })

    const families = [
      { ...couple(UNION, [KEPT, HUGH]), media: own },
      { ...couple(OTHER_UNION, [MERGED, HUGH]), media: photos(2000, half + 1) },
    ]
    expect(mergeRequest({ kept: kept(), merged: merged(), families })).toEqual({
      ok: false,
      reason: 'too_many_photos',
    })
  })
})

describe('mergeProblem', () => {
  const people = [KEPT, MERGED, ROSE, HUGH, LUCY, TOM].map((each) => someone(each, 'Ada'))
  const problem = (...families: Family[]) => [
    mergeProblem({ people, families }, KEPT, MERGED),
    mergeProblem({ people, families }, MERGED, KEPT),
  ]

  it.each<[string, Family[], string]>([
    ['partners', [couple(UNION, [KEPT, MERGED])], 'partners'],
    ['a parent and child', [couple(UNION, [KEPT], MERGED)], 'ancestor'],
    [
      'a grandparent and grandchild',
      [couple(UNION, [KEPT], LUCY), couple(OTHER_UNION, [LUCY], MERGED)],
      'ancestor',
    ],
  ])('refuses %s, who would become their own relative', (_, families, reason) => {
    expect(problem(...families)).toEqual([reason, reason])
  })

  it('counts step-parents too: nobody is their own', () => {
    const family = couple(UNION, [KEPT], MERGED)
    family.children = [{ personId: MERGED, relationships: { [KEPT]: 'step' } }]
    expect(problem(family)).toEqual(['ancestor', 'ancestor'])
  })

  it('refuses a person with themselves', () => {
    expect(mergeProblem({ people, families: [] }, KEPT, KEPT)).toBe('same_person')
  })

  it('allows a sister, a cousin and a stranger, and copes with a loop', () => {
    expect(problem(couple(UNION, [ROSE], KEPT, MERGED))).toEqual([undefined, undefined])
    expect(problem()).toEqual([undefined, undefined])
    const loop = [couple(UNION, [ROSE], HUGH), couple(OTHER_UNION, [HUGH], ROSE, KEPT)]
    expect(problem(...loop)).toEqual([undefined, undefined])
  })
})

describe('mergeRequest', () => {
  /** The changes, which must pass the API's own checks. */
  function changesFor(families: Family[], choices?: MergeChoices) {
    const merge = mergeRequest({ kept: kept(), merged: merged(), families, choices })
    if (!merge.ok) throw new Error(merge.reason)
    const parsed = parseChangesRequest(JSON.parse(JSON.stringify(merge.request)))
    expect(parsed.success).toBe(true)
    expect(merge.request.about).toEqual({ kind: 'merge', kept: KEPT, merged: MERGED })
    return merge.request.changes
  }
  const without = <T extends { version: number }>(record: T): Omit<T, 'version'> => {
    const { version, ...content } = record
    expect(version).toBeGreaterThan(0)
    return content
  }
  const updated = (family: Family, record: Partial<Family>) => ({
    action: 'update',
    type: 'family',
    version: family.version,
    record: { ...without(family), ...record },
  })
  const deleted = (type: 'family' | 'person', record: { id: string; version: number }) => ({
    action: 'delete',
    type,
    id: record.id,
    version: record.version,
  })

  it('updates the kept person and deletes the other, at the versions they were read', () => {
    expect(changesFor([])).toEqual([
      {
        action: 'update',
        type: 'person',
        version: 4,
        record: without(mergePeople(kept(), merged())),
      },
      deleted('person', merged()),
    ])
  })

  it('passes the choices on', () => {
    const merge = mergeRequest({
      kept: kept({ sex: 'male' }),
      merged: merged({ sex: 'female' }),
      families: [],
      choices: { sex: 'merged' },
    })
    expect(merge.ok && merge.request.changes[0]).toMatchObject({ record: { sex: 'female' } })
  })

  it('moves the other’s families, as a partner and as a child, with their relationships', () => {
    const asPartner: Family = {
      ...couple(UNION, [MERGED, HUGH]),
      children: [{ personId: LUCY, relationships: { [MERGED]: 'adopted' } }],
      version: 3,
    }
    const asChild: Family = {
      ...couple(OTHER_UNION, [ROSE], TOM, MERGED),
      children: [{ personId: TOM }, { personId: MERGED, relationships: { [ROSE]: 'foster' } }],
      version: 9,
    }
    expect(changesFor([asPartner, asChild]).slice(1)).toEqual([
      updated(asPartner, {
        partners: [KEPT, HUGH],
        children: [{ personId: LUCY, relationships: { [KEPT]: 'adopted' } }],
      }),
      updated(asChild, {
        children: [{ personId: TOM }, { personId: KEPT, relationships: { [ROSE]: 'foster' } }],
      }),
      deleted('person', merged()),
    ])
  })

  it('leaves the kept person’s own families alone', () => {
    expect(changesFor([couple(UNION, [KEPT, HUGH], LUCY)])).toHaveLength(2)
  })

  it('joins families that become the same couple, keeping the kept person’s', () => {
    // Given in any order.
    const theirs = couple(OTHER_UNION, [HUGH, MERGED], LUCY, TOM)
    const own = couple(UNION, [KEPT, HUGH], LUCY)
    expect(changesFor([theirs, own]).slice(1)).toEqual([
      updated(own, { children: [{ personId: LUCY }, { personId: TOM }] }),
      deleted('family', theirs),
      deleted('person', merged()),
    ])
  })

  it('joins the parents of someone recorded twice under the same couple', () => {
    const own = couple(UNION, [HUGH, ROSE], KEPT)
    const theirs = couple(OTHER_UNION, [ROSE, HUGH], TOM, MERGED)
    expect(changesFor([own, theirs]).slice(1, -1)).toEqual([
      updated(own, { children: [{ personId: KEPT }, { personId: TOM }] }),
      deleted('family', theirs),
    ])
  })

  it('leaves one child of two entered in one family', () => {
    const family = couple(UNION, [HUGH, ROSE], KEPT, TOM, MERGED)
    expect(changesFor([family]).slice(1, -1)).toEqual([
      updated(family, { children: [{ personId: KEPT }, { personId: TOM }] }),
    ])
  })

  it('joins a parent’s family with the couple’s only when they share a child', () => {
    const own = couple(UNION, [KEPT, HUGH], LUCY)
    const sharing = couple(SINGLE, [MERGED], LUCY)
    expect(changesFor([own, sharing]).slice(1, -1)).toEqual([deleted('family', sharing)])

    // Another child's other parent may be someone else.
    const separate = couple(SINGLE, [MERGED], TOM)
    expect(changesFor([own, separate]).slice(1, -1)).toEqual([
      updated(separate, { partners: [KEPT] }),
    ])
  })

  it('fills in the second parent when the kept person’s family lacks one', () => {
    const own = couple(UNION, [KEPT], LUCY)
    const theirs = couple(OTHER_UNION, [MERGED, HUGH], LUCY)
    expect(changesFor([own, theirs]).slice(1, -1)).toEqual([
      updated(own, { partners: [KEPT, HUGH] }),
      deleted('family', theirs),
    ])
  })

  it('refuses two people who have become partners, or parent and child', () => {
    const people = { kept: kept(), merged: merged() }
    expect(mergeRequest({ ...people, families: [couple(UNION, [KEPT, MERGED])] })).toEqual({
      ok: false,
      reason: 'partners',
    })
    expect(mergeRequest({ ...people, families: [couple(UNION, [MERGED], KEPT)] })).toEqual({
      ok: false,
      reason: 'ancestor',
    })
  })

  it('refuses a merge that needs more changes than one request holds', () => {
    const families = (count: number) =>
      Array.from({ length: count }, (_, n) => couple(id(1000 + n), [MERGED], id(2000 + n)))
    expect(changesFor(families(MAX_CHANGES - 2))).toHaveLength(MAX_CHANGES)
    expect(
      mergeRequest({ kept: kept(), merged: merged(), families: families(MAX_CHANGES - 1) }),
    ).toEqual({ ok: false, reason: 'too_many' })
  })
})

describe('the main photo of two people (#240)', () => {
  const main = (mediaId: string) => ({ fileId: `${mediaId.slice(0, -1)}9`, size: 9, mediaId })

  it('is the kept person’s, whatever the other has', () => {
    const both = merge(
      kept({}, { mainPhoto: main(MILL) }),
      merged({}, { mainPhoto: main(WEDDING) }),
    )
    expect(both.mainPhoto).toEqual(main(MILL))
    expect(merge(kept({}, { mainPhoto: main(MILL) }), merged()).mainPhoto).toEqual(main(MILL))
  })

  it('is the other’s when the kept person has none', () => {
    expect(merge(kept(), merged({}, { mainPhoto: main(WEDDING) })).mainPhoto).toEqual(main(WEDDING))
    expect(merge(kept(), merged())).not.toHaveProperty('mainPhoto')
  })
})
