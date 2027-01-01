import { describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import {
  familyDifferences,
  mediaDifferences,
  personDifferences,
  sourceDifferences,
} from './record-differences.ts'
import type { Family, Media, Person, Source } from './records.ts'

// The field-by-field difference of two copies of a record (#197), for the history's entry
// page. Made-up people and IDs only.

const ADA = '11111111-1111-4111-8111-111111111111'
const BRAM = '11111111-1111-4111-8111-111111111112'
const CLEO = '11111111-1111-4111-8111-111111111113'
const DOV = '11111111-1111-4111-8111-111111111114'
const FAMILY = '22222222-2222-4222-8222-222222222222'
const REGISTER = '33333333-3333-4333-8333-333333333331'
const CENSUS = '33333333-3333-4333-8333-333333333332'

const date = (text: string) => {
  const parsed = parseDate(text)
  if (parsed.warning) throw new Error(`${text} gave ${parsed.warning}`)
  return parsed.date
}

function ada(overrides: Partial<Person> = {}): Person {
  return {
    id: ADA,
    sex: 'female',
    names: [{ given: 'Ada', surname: 'Quillfeather' }],
    events: [
      { type: 'birth', date: date('1850'), place: { name: 'Fernsby' } },
      { type: 'census', date: date('1861') },
      { type: 'census', date: date('1871') },
    ],
    attributes: [{ type: 'occupation', value: 'Weaver' }],
    notes: ['Lived by the mill.'],
    citations: [{ sourceId: REGISTER, page: 'Folio 3' }],
    version: 4,
    ...overrides,
  }
}

function family(overrides: Partial<Family> = {}): Family {
  return {
    id: FAMILY,
    partners: [ADA, BRAM],
    children: [{ personId: CLEO }],
    events: [{ type: 'marriage', date: date('1872') }],
    version: 2,
    ...overrides,
  }
}

function source(overrides: Partial<Source> = {}): Source {
  return {
    id: REGISTER,
    title: 'Fernsby parish register',
    author: 'St Brannoc',
    notes: ['Transcribed.'],
    version: 1,
    ...overrides,
  }
}

describe('personDifferences', () => {
  it('finds none between a record and itself', () => {
    expect(personDifferences(ada(), ada())).toEqual([])
  })

  it('leaves out the ID, version, GEDCOM ID and raw GEDCOM, and ignores key order', () => {
    const before = ada()
    const after: Person = {
      ...ada({ version: 9, gedcomId: 'I7', raw: [{ tag: '_FOO', children: [] }] }),
      names: [{ surname: 'Quillfeather', given: 'Ada', raw: [{ tag: '_BAR', children: [] }] }],
    }
    expect(personDifferences(before, after)).toEqual([])
  })

  it('treats a field set to undefined as absent', () => {
    expect(
      personDifferences(ada(), {
        ...ada(),
        notes: ['Lived by the mill.'],
        gedcomId: undefined,
      }),
    ).toEqual([])
  })

  it('gives a new sex', () => {
    expect(personDifferences(ada(), ada({ sex: 'unknown' }))).toEqual([
      { field: 'sex', before: 'female', after: 'unknown' },
    ])
  })

  it('names the parts of a changed name', () => {
    const after = ada({ names: [{ given: 'Ada', surname: 'Newcombe', type: 'married' }] })
    expect(personDifferences(ada(), after)).toEqual([
      {
        field: 'names',
        change: 'changed',
        before: { given: 'Ada', surname: 'Quillfeather' },
        after: { given: 'Ada', surname: 'Newcombe', type: 'married' },
        parts: ['type', 'surname'],
      },
    ])
  })

  it('gives an added name, leaving the one kept alone', () => {
    const married = { given: 'Ada', surname: 'Newcombe', type: 'married' as const }
    const after = ada({ names: [...ada().names, married] })
    expect(personDifferences(ada(), after)).toEqual([
      { field: 'names', change: 'added', after: married },
    ])
  })

  it('pairs events of the same type, naming what changed', () => {
    const after = ada({
      events: [
        { type: 'birth', date: date('about 1850'), place: { name: 'Fernsby Mill' } },
        { type: 'census', date: date('1861') },
        { type: 'census', date: date('1871') },
      ],
    })
    expect(personDifferences(ada(), after)).toEqual([
      {
        field: 'events',
        change: 'changed',
        before: { type: 'birth', date: date('1850'), place: { name: 'Fernsby' } },
        after: { type: 'birth', date: date('about 1850'), place: { name: 'Fernsby Mill' } },
        parts: ['date', 'place'],
      },
    ])
  })

  it('gives removed items first, then changed and added ones in the order the record has them', () => {
    const death = { type: 'death' as const, date: date('1921') }
    const after = ada({
      events: [
        { type: 'birth', date: date('1850'), place: { name: 'Fernsby' } },
        { type: 'census', date: date('1881') },
        death,
      ],
    })
    expect(personDifferences(ada(), after)).toEqual([
      { field: 'events', change: 'removed', before: { type: 'census', date: date('1871') } },
      {
        field: 'events',
        change: 'changed',
        before: { type: 'census', date: date('1861') },
        after: { type: 'census', date: date('1881') },
        parts: ['date'],
      },
      { field: 'events', change: 'added', after: death },
    ])
  })

  it('pairs two events of one type by their order, once the same ones are matched', () => {
    const after = ada({
      events: [
        { type: 'birth', date: date('1850'), place: { name: 'Fernsby' } },
        { type: 'census', date: date('1861') },
        { type: 'census', date: date('1871'), place: { name: 'Lowmoor' } },
      ],
    })
    expect(personDifferences(ada(), after)).toEqual([
      {
        field: 'events',
        change: 'changed',
        before: { type: 'census', date: date('1871') },
        after: { type: 'census', date: date('1871'), place: { name: 'Lowmoor' } },
        parts: ['place'],
      },
    ])
  })

  it('finds no difference in a list put in another order', () => {
    const [birth, first, second] = ada().events ?? []
    if (!birth || !first || !second) throw new Error('The sample has three events')
    expect(personDifferences(ada(), ada({ events: [second, birth, first] }))).toEqual([])
  })

  it('gives a fact whose value changed, and a custom event whose label changed', () => {
    const before = ada({
      attributes: [{ type: 'occupation', value: 'Weaver' }],
      events: [{ type: 'custom', label: 'Apprenticeship' }],
    })
    const after = ada({
      attributes: [{ type: 'occupation', value: 'Mill manager' }],
      events: [{ type: 'custom', label: 'Indenture' }],
    })
    expect(personDifferences(before, after)).toEqual([
      {
        field: 'events',
        change: 'changed',
        before: { type: 'custom', label: 'Apprenticeship' },
        after: { type: 'custom', label: 'Indenture' },
        parts: ['label'],
      },
      {
        field: 'attributes',
        change: 'changed',
        before: { type: 'occupation', value: 'Weaver' },
        after: { type: 'occupation', value: 'Mill manager' },
        parts: ['value'],
      },
    ])
  })

  it('gives notes edited, added and removed', () => {
    const before = ada({ notes: ['Lived by the mill.', 'Had three brothers.'] })
    const after = ada({ notes: ['Lived by the old mill.', 'Had three brothers.', 'Sang.'] })
    expect(personDifferences(before, after)).toEqual([
      {
        field: 'notes',
        change: 'changed',
        before: 'Lived by the mill.',
        after: 'Lived by the old mill.',
        parts: [],
      },
      { field: 'notes', change: 'added', after: 'Sang.' },
    ])
  })

  it('pairs citations by source', () => {
    const census = { sourceId: CENSUS, page: 'Piece 12' }
    const after = ada({ citations: [{ sourceId: REGISTER, page: 'Folio 4', quality: 3 }, census] })
    expect(personDifferences(ada(), after)).toEqual([
      {
        field: 'citations',
        change: 'changed',
        before: { sourceId: REGISTER, page: 'Folio 3' },
        after: { sourceId: REGISTER, page: 'Folio 4', quality: 3 },
        parts: ['page', 'quality'],
      },
      { field: 'citations', change: 'added', after: census },
    ])
  })

  it('gives an event whose citations or notes changed', () => {
    const after = ada({
      events: [
        {
          type: 'birth',
          date: date('1850'),
          place: { name: 'Fernsby' },
          citations: [{ sourceId: REGISTER }],
          notes: ['At home.'],
        },
        { type: 'census', date: date('1861') },
        { type: 'census', date: date('1871') },
      ],
    })
    expect(personDifferences(ada(), after)).toMatchObject([
      { field: 'events', change: 'changed', parts: ['notes', 'citations'] },
    ])
  })

  it('gives everything as added for a new person, and as removed for a deleted one', () => {
    const added = personDifferences(undefined, ada())
    expect(added).toEqual([
      { field: 'sex', after: 'female' },
      { field: 'names', change: 'added', after: { given: 'Ada', surname: 'Quillfeather' } },
      ...(ada().events ?? []).map((event) => ({ field: 'events', change: 'added', after: event })),
      { field: 'attributes', change: 'added', after: { type: 'occupation', value: 'Weaver' } },
      { field: 'notes', change: 'added', after: 'Lived by the mill.' },
      { field: 'citations', change: 'added', after: { sourceId: REGISTER, page: 'Folio 3' } },
    ])
    const removed = personDifferences(ada(), undefined)
    expect(removed[0]).toEqual({ field: 'sex', before: 'female' })
    expect(removed.slice(1).every((each) => 'change' in each && each.change === 'removed')).toBe(
      true,
    )
    expect(removed).toHaveLength(added.length)
  })
})

describe('familyDifferences', () => {
  it('finds none between a family and itself', () => {
    expect(familyDifferences(family(), family())).toEqual([])
  })

  it('gives partners added and removed', () => {
    expect(familyDifferences(family(), family({ partners: [ADA, DOV] }))).toEqual([
      { field: 'partners', change: 'removed', before: BRAM },
      { field: 'partners', change: 'added', after: DOV },
    ])
  })

  it('gives a child added, and one removed', () => {
    const after = family({ children: [{ personId: DOV }] })
    expect(familyDifferences(family(), after)).toEqual([
      { field: 'children', change: 'removed', before: { personId: CLEO } },
      { field: 'children', change: 'added', after: { personId: DOV } },
    ])
  })

  it("gives a child's relationship to a parent that changed", () => {
    const after = family({ children: [{ personId: CLEO, relationships: { [BRAM]: 'adopted' } }] })
    expect(familyDifferences(family(), after)).toEqual([
      {
        field: 'children',
        change: 'changed',
        before: { personId: CLEO },
        after: { personId: CLEO, relationships: { [BRAM]: 'adopted' } },
        parts: ['relationships'],
      },
    ])
  })

  it('finds no difference in children put in another order', () => {
    const before = family({ children: [{ personId: CLEO }, { personId: DOV }] })
    const after = family({ children: [{ personId: DOV }, { personId: CLEO }] })
    expect(familyDifferences(before, after)).toEqual([])
  })

  it('gives a family event, note or citation that changed', () => {
    const after = family({
      events: [{ type: 'marriage', date: date('1873') }],
      notes: ['Married in the chapel.'],
      citations: [{ sourceId: REGISTER }],
    })
    expect(familyDifferences(family(), after)).toEqual([
      {
        field: 'events',
        change: 'changed',
        before: { type: 'marriage', date: date('1872') },
        after: { type: 'marriage', date: date('1873') },
        parts: ['date'],
      },
      { field: 'notes', change: 'added', after: 'Married in the chapel.' },
      { field: 'citations', change: 'added', after: { sourceId: REGISTER } },
    ])
  })

  it('gives everything as added for a new family', () => {
    expect(familyDifferences(undefined, family())).toEqual([
      { field: 'partners', change: 'added', after: ADA },
      { field: 'partners', change: 'added', after: BRAM },
      { field: 'children', change: 'added', after: { personId: CLEO } },
      { field: 'events', change: 'added', after: { type: 'marriage', date: date('1872') } },
    ])
  })
})

describe('sourceDifferences', () => {
  it('finds none between a source and itself', () => {
    expect(sourceDifferences(source(), source())).toEqual([])
  })

  it('gives each field that changed, was added or was removed, in the order a source has them', () => {
    const after = source({
      title: 'Fernsby register of baptisms',
      author: undefined,
      publication: 'County record office',
      repository: { name: 'County archive', callNumber: 'PR/12' },
    })
    expect(sourceDifferences(source(), after)).toEqual([
      {
        field: 'title',
        before: 'Fernsby parish register',
        after: 'Fernsby register of baptisms',
      },
      { field: 'author', before: 'St Brannoc' },
      { field: 'publication', after: 'County record office' },
      { field: 'repository', after: { name: 'County archive', callNumber: 'PR/12' } },
    ])
  })

  it('gives notes as for people', () => {
    expect(sourceDifferences(source(), source({ notes: [] }))).toEqual([
      { field: 'notes', change: 'removed', before: 'Transcribed.' },
    ])
  })

  it('gives everything as removed for a deleted source', () => {
    expect(sourceDifferences(source(), undefined)).toEqual([
      { field: 'title', before: 'Fernsby parish register' },
      { field: 'author', before: 'St Brannoc' },
      { field: 'notes', change: 'removed', before: 'Transcribed.' },
    ])
  })
})

// Photos and documents (ADR 0015, #243).

describe('links to photos and documents', () => {
  const [MILL, FAIR] = [
    '44444444-4444-4444-8444-444444444441',
    '44444444-4444-4444-8444-444444444442',
  ] as const

  it('gives those a person, family or source was linked to and unlinked from', () => {
    const links = [
      { field: 'media', change: 'removed', before: MILL },
      { field: 'media', change: 'added', after: FAIR },
    ]
    expect(personDifferences(ada({ media: [MILL] }), ada({ media: [FAIR] }))).toEqual(links)
    expect(familyDifferences(family({ media: [MILL] }), family({ media: [FAIR] }))).toEqual(links)
    expect(sourceDifferences(source({ media: [MILL] }), source({ media: [FAIR] }))).toEqual(links)
  })

  it('finds none when only their order changed, or an empty list went', () => {
    expect(personDifferences(ada({ media: [MILL, FAIR] }), ada({ media: [FAIR, MILL] }))).toEqual(
      [],
    )
    expect(personDifferences(ada({ media: [] }), ada())).toEqual([])
  })

  it("gives a person's main photo when it was set, changed or removed", () => {
    const [first, second] = [
      { fileId: FAIR, size: 30_000, mediaId: MILL },
      { fileId: MILL, size: 20_000, mediaId: MILL },
    ]
    expect(personDifferences(ada(), ada({ mainPhoto: first }))).toEqual([
      { field: 'mainPhoto', after: first },
    ])
    expect(personDifferences(ada({ mainPhoto: first }), ada({ mainPhoto: second }))).toEqual([
      { field: 'mainPhoto', before: first, after: second },
    ])
    expect(personDifferences(ada({ mainPhoto: first }), ada())).toEqual([
      { field: 'mainPhoto', before: first },
    ])
  })
})

describe('mediaDifferences', () => {
  const photo = (overrides: Partial<Media> = {}): Media => ({
    id: '44444444-4444-4444-8444-444444444441',
    fileId: '55555555-5555-4555-8555-555555555551',
    format: 'jpeg',
    size: 1_000,
    width: 20,
    height: 10,
    version: 1,
    ...overrides,
  })

  it('gives each detail set, changed or removed', () => {
    const before = photo({ title: 'The mill', date: date('1890'), notes: ['By the wheel.'] })
    const after = photo({
      title: 'The old mill',
      place: { name: 'Fernsby' },
      notes: ['By the wheel, in spring.'],
      version: 2,
    })
    expect(mediaDifferences(before, after)).toEqual([
      { field: 'title', before: 'The mill', after: 'The old mill' },
      { field: 'date', before: date('1890') },
      { field: 'place', after: { name: 'Fernsby' } },
      {
        field: 'notes',
        change: 'changed',
        before: 'By the wheel.',
        after: 'By the wheel, in spring.',
        parts: [],
      },
    ])
  })

  it('gives the details a photo was added or deleted with, and nothing of its file', () => {
    expect(mediaDifferences(undefined, photo({ title: 'The mill' }))).toEqual([
      { field: 'title', after: 'The mill' },
    ])
    expect(mediaDifferences(photo({ title: 'The mill' }), undefined)).toEqual([
      { field: 'title', before: 'The mill' },
    ])
    expect(mediaDifferences(undefined, photo())).toEqual([])
  })
})
