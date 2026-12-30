import { parseDate, type Family, type GenealogicalDate, type Person } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import {
  citedSources,
  facts,
  fullName,
  marriageYear,
  nameLabel,
  timeline,
} from './person-details.ts'

// What the person page shows from the full records (#86): names, a timeline, facts and the
// sources cited.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`
const HAZEL = id(1)
const ROWAN = id(2)
const LARCH = id(3)
const S_REGISTER = id(11)
const S_BANNS = id(12)

function date(text: string): GenealogicalDate {
  const result = parseDate(text)
  if (result.warning) throw new Error(`"${text}" gave the warning ${result.warning}`)
  return result.date
}

const HAZEL_RECORD: Person = {
  id: HAZEL,
  sex: 'female',
  names: [
    { type: 'birth', given: 'Hazel', surname: 'Brightwater' },
    { type: 'married', given: 'Hazel', surname: 'Quince' },
  ],
  events: [
    { type: 'death', date: date('ABT 1910'), cause: 'Fever' },
    {
      type: 'birth',
      date: date('MAR 1850'),
      place: { name: 'Little Fenwick' },
      citations: [{ sourceId: S_REGISTER, page: 'Baptisms 1850, folio 2', quality: 3 }],
    },
    { type: 'baptism', date: date('2 APR 1850'), notes: ['Baptised at home.'] },
    { type: 'residence', date: date('BET 1870 AND 1875'), place: { name: 'Mossbury' } },
    { type: 'census' },
    { type: 'custom', label: 'Apprenticeship', date: date('1864'), description: 'To a weaver' },
  ],
  attributes: [
    { type: 'occupation', value: 'Weaver' },
    { type: 'religion', value: 'Quaker', date: date('1880') },
  ],
  notes: ['Kept the village records.'],
  citations: [{ sourceId: S_REGISTER, page: 'p. 4' }],
  raw: [{ tag: '_UID', value: 'ABC123', children: [] }],
  version: 2,
}

const MARRIAGE: Family = {
  id: id(21),
  partners: [HAZEL, ROWAN],
  events: [
    {
      type: 'marriage',
      date: date('1872'),
      place: { name: 'Mossbury' },
      citations: [{ sourceId: S_BANNS, text: 'Married by banns', notes: ['Witness: Elm'] }],
    },
  ],
  children: [],
  version: 1,
}

const SECOND: Family = {
  id: id(22),
  partners: [LARCH, HAZEL],
  events: [{ type: 'divorce' }],
  children: [],
  citations: [{ sourceId: S_BANNS, page: 'Entry 9' }],
  version: 1,
}

describe('fullName', () => {
  it('puts every part of a name together, with the nickname in quotes', () => {
    expect(
      fullName({
        prefix: 'Rev.',
        given: 'Silas',
        nickname: 'Sy',
        surnamePrefix: 'de',
        surname: 'Quillfeather',
        suffix: 'Jr.',
      }),
    ).toBe('Rev. Silas “Sy” de Quillfeather Jr.')
    expect(fullName({ nickname: 'Haze' })).toBe('“Haze”')
  })
})

describe('nameLabel', () => {
  it('says what kind of name it is', () => {
    expect(nameLabel('birth')).toBe('Birth name')
    expect(nameLabel('married')).toBe('Married name')
    expect(nameLabel('aka')).toBe('Also known as')
    expect(nameLabel('other')).toBe('Other name')
    expect(nameLabel(undefined)).toBeUndefined()
  })
})

describe('timeline', () => {
  const items = timeline(HAZEL_RECORD, [MARRIAGE, SECOND])

  it('orders dated events by date, with family events among them', () => {
    expect(items.map((item) => item.title)).toEqual([
      'Birth',
      'Baptism',
      'Apprenticeship',
      'Residence',
      'Marriage',
      'Religion',
      'Death',
      'Census',
      'Divorce',
    ])
  })

  it('gives dates in words, places, details and notes', () => {
    expect(items[0]).toMatchObject({ title: 'Birth', date: 'March 1850', place: 'Little Fenwick' })
    expect(items[1]).toMatchObject({ notes: ['Baptised at home.'] })
    expect(items[2]).toMatchObject({ title: 'Apprenticeship', detail: 'To a weaver' })
    expect(items[3]).toMatchObject({ date: 'between 1870 and 1875', place: 'Mossbury' })
    expect(items[5]).toMatchObject({ title: 'Religion', detail: 'Quaker', date: '1880' })
    expect(items[6]).toMatchObject({ title: 'Death', date: 'about 1910', cause: 'Fever' })
    expect(items[7]).toMatchObject({ title: 'Census', notes: [] })
    expect(items[7]?.date).toBeUndefined()
  })

  it('names the partner in family events', () => {
    expect(items[4]).toMatchObject({ title: 'Marriage', partnerId: ROWAN, date: '1872' })
    expect(items[8]).toMatchObject({ title: 'Divorce', partnerId: LARCH })
  })

  it('gives the age at each event when it can be worked out', () => {
    expect(items.map((item) => item.age)).toEqual([
      undefined,
      'under 1',
      'about 14',
      undefined,
      'about 22',
      'about 30',
      'about 60',
      undefined,
      undefined,
    ])
  })

  it('works ages out from a christening or baptism when there is no birth, approximately', () => {
    const baptised: Person = {
      ...HAZEL_RECORD,
      events: [
        { type: 'baptism', date: date('2 APR 1850') },
        { type: 'death', date: date('2 APR 1910') },
      ],
      attributes: [],
    }
    expect(timeline(baptised, []).map((item) => item.age)).toEqual([undefined, 'about 60'])
  })

  it('is empty for someone with no events', () => {
    expect(timeline({ ...HAZEL_RECORD, events: [], attributes: [] }, [])).toEqual([])
  })
})

describe('facts', () => {
  it('lists attributes with no date, which have no place on the timeline', () => {
    expect(facts(HAZEL_RECORD)).toEqual([
      expect.objectContaining({ title: 'Occupation', detail: 'Weaver' }),
    ])
  })
})

describe('citedSources', () => {
  it('groups citations by source, in the order first cited, saying what each supports', () => {
    expect(citedSources(HAZEL_RECORD, [MARRIAGE, SECOND])).toEqual([
      {
        sourceId: S_REGISTER,
        citations: [
          { about: 'This person', page: 'p. 4', notes: [] },
          {
            about: 'Birth',
            page: 'Baptisms 1850, folio 2',
            quality: 'Direct and primary evidence',
            notes: [],
          },
        ],
      },
      {
        sourceId: S_BANNS,
        citations: [
          { about: 'Marriage', text: 'Married by banns', notes: ['Witness: Elm'] },
          { about: 'Family', page: 'Entry 9', notes: [] },
        ],
      },
    ])
  })

  it('includes citations on names and facts', () => {
    const person: Person = {
      ...HAZEL_RECORD,
      names: [{ given: 'Hazel', surname: 'Brightwater', citations: [{ sourceId: S_BANNS }] }],
      events: [],
      attributes: [
        { type: 'occupation', value: 'Weaver', citations: [{ sourceId: S_BANNS, quality: 0 }] },
      ],
      citations: [],
    }
    expect(citedSources(person, [])).toEqual([
      {
        sourceId: S_BANNS,
        citations: [
          { about: 'Name: Hazel Brightwater', notes: [] },
          { about: 'Occupation', quality: 'Unreliable', notes: [] },
        ],
      },
    ])
  })
})

describe('marriageYear (#175)', () => {
  const family = (...events: NonNullable<Family['events']>): Family => ({
    id: id(21),
    partners: [HAZEL, ROWAN],
    children: [],
    events,
    version: 1,
  })

  it.each([
    ['12 MAR 1872', '1872'],
    ['ABT 1872', 'about 1872'],
    ['EST 1872', 'about 1872'],
    ['BEF 1872', 'before 1872'],
    ['AFT 1872', 'after 1872'],
    ['BET 1870 AND 1872', 'between 1870 and 1872'],
  ])('reads %s as %s', (text, year) => {
    expect(marriageYear(family({ type: 'marriage', date: date(text) }))).toBe(year)
  })

  it('takes the first marriage that has a year', () => {
    expect(
      marriageYear(
        family(
          { type: 'engagement', date: date('1870') },
          { type: 'marriage' },
          { type: 'marriage', date: date('(in the spring)') },
          { type: 'marriage', date: date('1872') },
          { type: 'marriage', date: date('1880') },
        ),
      ),
    ).toBe('1872')
  })

  it('is undefined when no marriage has a year', () => {
    expect(marriageYear(family())).toBeUndefined()
    expect(marriageYear({ ...family(), events: undefined })).toBeUndefined()
    expect(marriageYear(family({ type: 'divorce', date: date('1890') }))).toBeUndefined()
  })
})
