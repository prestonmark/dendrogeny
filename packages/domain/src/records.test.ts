import { describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import {
  LONG_TEXT,
  SHORT_TEXT,
  familySchema,
  personSchema,
  rawGedcomSchema,
  sourceSchema,
  type Family,
  type Person,
  type Source,
} from './records.ts'

// Fixed IDs: records use UUIDs.
const PERSON_A = '6f1c2a9e-0b7d-4e3a-9c5b-8d7e6f1a2b3c'
const PERSON_B = '0a9b8c7d-6e5f-4031-8a3b-4c5d6e7f8091'
const PERSON_C = '1d2c3b4a-5968-4f6e-9d4c-3b2a19080706'
const PERSON_D = '5a0f3c2e-8b1d-4e6f-9a7c-2d4b6e8f0a1c'
const FAMILY_ID = '7b3e9f10-2c4d-4a5b-8e6f-0a1b2c3d4e5f'
const SOURCE_ID = '9c8b7a6f-5e4d-4c3b-a2a1-0f9e8d7c6b5a'

const date = (text: string) => parseDate(text).date

const minimalPerson: Person = { id: PERSON_A, sex: 'unknown', names: [], version: 1 }

const fullPerson: Person = {
  id: PERSON_A,
  gedcomId: 'I1',
  sex: 'female',
  names: [
    {
      type: 'birth',
      prefix: 'Rev.',
      given: 'Charity Ann',
      surnamePrefix: 'de',
      surname: 'Bramblewick',
      suffix: 'Jr.',
      nickname: 'Cherry',
      citations: [{ sourceId: SOURCE_ID, page: 'folio 3' }],
      raw: [{ tag: 'ROMN', value: 'Charity Bramblewick', children: [] }],
    },
    { type: 'married', given: 'Charity Ann', surname: 'Quillfeather' },
  ],
  events: [
    {
      type: 'birth',
      date: date('12 APR 1725'),
      place: {
        name: 'Little Mossbury, Quarrel County, Esterland',
        latitude: 45.1234,
        longitude: -12.3456,
      },
      citations: [
        {
          sourceId: SOURCE_ID,
          page: 'Baptisms 1725, entry 9',
          quality: 3,
          date: date('20 APR 1725'),
          text: 'Charity, daughter of Ezekiel and Mercy.',
          notes: ['Faded ink.'],
          raw: [{ tag: 'OBJE', pointer: 'M2', children: [] }],
        },
      ],
    },
    { type: 'death', date: date('ABT 1755'), cause: 'Fever', age: '29y' },
    { type: 'custom', label: 'Apprenticeship', date: date('1740'), description: 'To a weaver' },
  ],
  attributes: [
    { type: 'occupation', value: 'Weaver', date: date('FROM 1745 TO 1755') },
    { type: 'custom', label: 'Hobby', value: 'Lacemaking' },
  ],
  notes: ['Charity ran the household accounts.\nShe kept them in a green ledger.'],
  citations: [{ sourceId: SOURCE_ID }],
  raw: [{ tag: '_UID', value: '6F1C2A9E0B7D4E3A9C5B8D7E6F1A2B3C', children: [] }],
  version: 3,
}

const minimalFamily: Family = { id: FAMILY_ID, partners: [], children: [], version: 1 }

const fullFamily: Family = {
  id: FAMILY_ID,
  gedcomId: 'F10',
  partners: [PERSON_A, PERSON_B],
  events: [
    { type: 'marriage', date: date('2 MAY 1748'), place: { name: 'Little Mossbury' } },
    { type: 'custom', label: 'Partnership', date: date('FROM 1788') },
  ],
  children: [
    { personId: PERSON_C },
    { personId: PERSON_D, relationships: { [PERSON_A]: 'birth', [PERSON_B]: 'adopted' } },
  ],
  notes: ['They met at the mill.'],
  citations: [{ sourceId: SOURCE_ID, page: 'Bond 117' }],
  raw: [{ tag: 'CHAN', children: [{ tag: 'DATE', value: '1 JAN 2000', children: [] }] }],
  version: 1,
}

const minimalSource: Source = { id: SOURCE_ID, title: 'Parish registers', version: 1 }

const fullSource: Source = {
  id: SOURCE_ID,
  gedcomId: 'S1',
  title: 'Parish registers of Little Mossbury',
  author: 'Little Mossbury parish clerk',
  publication: 'Manuscript registers, 1690 to 1812',
  abbreviation: 'Mossbury registers',
  text: 'Baptisms, marriages and burials.',
  repository: { gedcomId: 'R1', name: 'Quarrel County Record Office', callNumber: 'MR/1/4' },
  notes: ['Some pages are missing.'],
  raw: [{ tag: 'OBJE', pointer: 'M1', children: [] }],
  version: 2,
}

function rejects(schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) {
  expect(schema.safeParse(value).success).toBe(false)
}

describe('personSchema', () => {
  it.each([
    ['a minimal person', minimalPerson],
    ['a person using every field', fullPerson],
  ])('accepts %s', (_case, person) => {
    expect(personSchema.parse(person)).toEqual(person)
  })

  it.each(['male', 'female', 'other', 'unknown'] as const)('accepts sex %s', (sex) => {
    expect(personSchema.parse({ ...minimalPerson, sex }).sex).toBe(sex)
  })

  it('accepts a name with only a surname, or only a given name', () => {
    for (const name of [{ surname: 'Wickersham' }, { given: 'Wren' }]) {
      expect(personSchema.safeParse({ ...minimalPerson, names: [name] }).success).toBe(true)
    }
  })

  it('accepts every date form, including phrases', () => {
    for (const text of ['BET 1900 AND 1910', '(during the great frost)', 'spring 1900']) {
      const person = { ...minimalPerson, events: [{ type: 'birth', date: date(text) }] }
      expect(personSchema.safeParse(person).success, text).toBe(true)
    }
  })

  it.each([
    ['an ID that is not a UUID', { ...minimalPerson, id: 'I1' }],
    ['an unknown sex', { ...minimalPerson, sex: 'M' }],
    ['a name with no parts', { ...minimalPerson, names: [{ type: 'birth' }] }],
    ['an unknown name type', { ...minimalPerson, names: [{ given: 'Ann', type: 'maiden' }] }],
    ['an unknown event type', { ...minimalPerson, events: [{ type: 'marriage' }] }],
    ['a custom event with no label', { ...minimalPerson, events: [{ type: 'custom' }] }],
    ['an attribute with no value', { ...minimalPerson, attributes: [{ type: 'occupation' }] }],
    [
      'a latitude out of range',
      { ...minimalPerson, events: [{ type: 'birth', place: { name: 'Pole', latitude: 91 } }] },
    ],
    [
      'a citation quality above 3',
      { ...minimalPerson, citations: [{ sourceId: SOURCE_ID, quality: 4 }] },
    ],
    [
      'a citation of a source ID that is not a UUID',
      { ...minimalPerson, citations: [{ sourceId: 'S1' }] },
    ],
    ['a version below 1', { ...minimalPerson, version: 0 }],
  ])('rejects %s', (_case, person) => {
    rejects(personSchema, person)
  })

  it('limits short and long text', () => {
    const name = (given: string) => ({ ...minimalPerson, names: [{ given }] })
    expect(personSchema.safeParse(name('x'.repeat(SHORT_TEXT))).success).toBe(true)
    rejects(personSchema, name('x'.repeat(SHORT_TEXT + 1)))

    const note = (text: string) => ({ ...minimalPerson, notes: [text] })
    expect(personSchema.safeParse(note('x'.repeat(LONG_TEXT))).success).toBe(true)
    rejects(personSchema, note('x'.repeat(LONG_TEXT + 1)))
  })
})

describe('familySchema', () => {
  it.each([
    ['a minimal family', minimalFamily],
    ['a family using every field', fullFamily],
    [
      'a family with one partner',
      { ...minimalFamily, partners: [PERSON_A], children: [{ personId: PERSON_C }] },
    ],
    [
      'a family with children and no known partners',
      { ...minimalFamily, children: [{ personId: PERSON_C }] },
    ],
  ])('accepts %s', (_case, family) => {
    expect(familySchema.parse(family)).toEqual(family)
  })

  it.each(['birth', 'adopted', 'step', 'foster', 'other', 'unknown'] as const)(
    'accepts the child relationship %s',
    (relationship) => {
      const family = {
        ...minimalFamily,
        partners: [PERSON_A],
        children: [{ personId: PERSON_C, relationships: { [PERSON_A]: relationship } }],
      }
      expect(familySchema.safeParse(family).success).toBe(true)
    },
  )

  it.each([
    ['more than two partners', { ...minimalFamily, partners: [PERSON_A, PERSON_B, PERSON_C] }],
    ['the same person as both partners', { ...minimalFamily, partners: [PERSON_A, PERSON_A] }],
    [
      'a child who is also a partner',
      { ...minimalFamily, partners: [PERSON_A], children: [{ personId: PERSON_A }] },
    ],
    [
      'a child listed twice',
      { ...minimalFamily, children: [{ personId: PERSON_C }, { personId: PERSON_C }] },
    ],
    [
      'a relationship to someone who is not a partner',
      {
        ...minimalFamily,
        partners: [PERSON_A],
        children: [{ personId: PERSON_C, relationships: { [PERSON_B]: 'birth' } }],
      },
    ],
    [
      'an unknown relationship type',
      {
        ...minimalFamily,
        partners: [PERSON_A],
        children: [{ personId: PERSON_C, relationships: { [PERSON_A]: 'sealing' } }],
      },
    ],
    ['an unknown family event type', { ...minimalFamily, events: [{ type: 'birth' }] }],
  ])('rejects %s', (_case, family) => {
    rejects(familySchema, family)
  })
})

describe('sourceSchema', () => {
  it.each([
    ['a minimal source', minimalSource],
    ['a source using every field', fullSource],
  ])('accepts %s', (_case, source) => {
    expect(sourceSchema.parse(source)).toEqual(source)
  })

  it.each([
    ['an empty title', { ...minimalSource, title: '' }],
    ['a missing title', { id: SOURCE_ID, version: 1 }],
    ['a repository with no name', { ...minimalSource, repository: { callNumber: 'A1' } }],
    ['an over-long title', { ...minimalSource, title: 'x'.repeat(SHORT_TEXT + 1) }],
  ])('rejects %s', (_case, source) => {
    rejects(sourceSchema, source)
  })
})

describe('rawGedcomSchema', () => {
  it('accepts nested structures', () => {
    const raw = {
      tag: 'OBJE',
      children: [
        {
          tag: 'FILE',
          value: 'portrait.jpg',
          children: [{ tag: 'FORM', value: 'jpg', children: [] }],
        },
      ],
    }
    expect(rawGedcomSchema.parse(raw)).toEqual(raw)
  })

  it.each([
    ['an invalid tag', { tag: 'NA.ME', children: [] }],
    ['an invalid nested tag', { tag: 'OBJE', children: [{ tag: '', children: [] }] }],
    ['missing children', { tag: 'OBJE' }],
  ])('rejects %s', (_case, raw) => {
    rejects(rawGedcomSchema, raw)
  })
})
