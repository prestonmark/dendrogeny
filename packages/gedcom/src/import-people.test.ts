import { readFileSync } from 'node:fs'
import {
  familySchema,
  personSchema,
  SHORT_TEXT,
  type Family,
  type Person,
} from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { importPeopleAndFamilies, type ImportedPeopleAndFamilies } from './import-people.ts'
import { readGedcom, type GedcomFile } from './read.ts'

// --- Helpers ---

/** Predictable UUIDs, so tests can name records. */
function idMaker(): () => string {
  let next = 0
  return () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`
}

function fileFrom(lines: string[], version = '5.5.1'): GedcomFile {
  const head = ['0 HEAD', '1 GEDC', `2 VERS ${version}`]
  if (version !== '7.0') head.push('1 CHAR UTF-8')
  const text = [...head, ...lines, '0 TRLR'].join('\n') + '\n'
  const result = readGedcom(new TextEncoder().encode(text))
  if (!result.ok) throw new Error(result.error)
  return result.file
}

/** Line numbers in these files: HEAD takes lines 1–4, so the first body line is line 5. */
function imported(lines: string[], version?: string): ImportedPeopleAndFamilies {
  return importPeopleAndFamilies(fileFrom(lines, version), { newId: idMaker() })
}

function person(result: ImportedPeopleAndFamilies, gedcomId: string): Person {
  const found = result.people.find((candidate) => candidate.gedcomId === gedcomId)
  if (!found) throw new Error(`no person ${gedcomId}`)
  return found
}

function family(result: ImportedPeopleAndFamilies, gedcomId: string): Family {
  const found = result.families.find((candidate) => candidate.gedcomId === gedcomId)
  if (!found) throw new Error(`no family ${gedcomId}`)
  return found
}

const idOf = (result: ImportedPeopleAndFamilies, gedcomId: string) => person(result, gedcomId).id

function codes(result: ImportedPeopleAndFamilies): string[] {
  return result.warnings.map((warning) => warning.code)
}

function fixture(name: string): ImportedPeopleAndFamilies {
  const bytes = readFileSync(new URL(`../../../fixtures/synthetic/${name}`, import.meta.url))
  const result = readGedcom(new Uint8Array(bytes))
  if (!result.ok) throw new Error(result.error)
  return importPeopleAndFamilies(result.file, { newId: idMaker() })
}

// --- Records and IDs ---

describe('records and IDs', () => {
  it('gives every person and family a new UUID and keeps the GEDCOM ID', () => {
    const result = imported(['0 @I1@ INDI', '1 FAMS @F1@', '0 @F1@ FAM', '1 HUSB @I1@'])
    expect(result.people).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        gedcomId: 'I1',
        sex: 'unknown',
        names: [],
        version: 1,
      },
    ])
    expect(result.families).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000002',
        gedcomId: 'F1',
        partners: ['00000000-0000-4000-8000-000000000001'],
        children: [],
        version: 1,
      },
    ])
  })

  it('ignores records other than people and families, which the next issue imports', () => {
    const result = imported(['0 @S1@ SOUR', '1 TITL A source', '0 @N1@ NOTE A note', '0 @I1@ INDI'])
    expect(result.people).toHaveLength(1)
    expect(result.families).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('drops change stamps and counts them', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
      '3 TIME 10:00:00',
      '0 @F1@ FAM',
      '1 CHAN',
      '2 DATE 2 JAN 2020',
    ])
    expect(person(result, 'I1').raw).toBeUndefined()
    expect(family(result, 'F1').raw).toBeUndefined()
    expect(result.droppedChangeStamps).toBe(2)
  })
})

// --- Names and sex ---

describe('names', () => {
  it.each([
    ['Ann /Lee/', { given: 'Ann', surname: 'Lee' }],
    ['Rupert /Quillfeather/ Esq.', { given: 'Rupert', surname: 'Quillfeather', suffix: 'Esq.' }],
    ['Wren', { given: 'Wren' }],
    ['/Wickersham/', { surname: 'Wickersham' }],
    ['Mary Ann  /Lee/', { given: 'Mary Ann', surname: 'Lee' }],
  ])('reads %s', (value, expected) => {
    expect(person(imported(['0 @I1@ INDI', `1 NAME ${value}`]), 'I1').names).toEqual([expected])
  })

  it('lets name parts override what the value says', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NAME Rev. Silas /de Quill/ Jr.',
      '2 NPFX Rev.',
      '2 GIVN Silas Josiah',
      '2 SPFX de',
      '2 SURN Quill',
      '2 NSFX Jr.',
      '2 NICK Si',
    ])
    expect(person(result, 'I1').names).toEqual([
      {
        prefix: 'Rev.',
        given: 'Silas Josiah',
        surnamePrefix: 'de',
        surname: 'Quill',
        suffix: 'Jr.',
        nickname: 'Si',
      },
    ])
  })

  it('takes the prefix and surname prefix out of the value when there are no other parts', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NAME Rev. Silas /de Quill/',
      '2 NPFX Rev.',
      '2 SPFX de',
    ])
    expect(person(result, 'I1').names).toEqual([
      { prefix: 'Rev.', given: 'Silas', surnamePrefix: 'de', surname: 'Quill' },
    ])
  })

  it.each([
    ['birth', 'birth'],
    ['married', 'married'],
    ['aka', 'aka'],
    ['maiden', 'birth'],
    ['immigrant', 'other'],
    ['MARRIED', 'married'],
    ['PROFESSIONAL', 'other'],
  ])('reads the name type %s as %s', (value, expected) => {
    const result = imported(['0 @I1@ INDI', '1 NAME Ann /Lee/', `2 TYPE ${value}`])
    expect(person(result, 'I1').names[0]?.type).toBe(expected)
  })

  it('keeps several names in order and skips empty ones', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NAME Ann /Lee/',
      '1 NAME //',
      '1 NAME Ann /Holt/',
      '2 TYPE married',
    ])
    expect(person(result, 'I1').names.map((name) => name.surname)).toEqual(['Lee', 'Holt'])
  })

  it('keeps unmapped name structures raw on the name', () => {
    const result = imported(['0 @I1@ INDI', '1 NAME Ann /Lee/', '2 ROMN Ann Lee', '3 TYPE pinyin'])
    expect(person(result, 'I1').names[0]?.raw).toEqual([
      { tag: 'ROMN', value: 'Ann Lee', children: [{ tag: 'TYPE', value: 'pinyin', children: [] }] },
    ])
  })
})

describe('sex', () => {
  it.each([
    ['M', 'male'],
    ['F', 'female'],
    ['X', 'other'],
    ['U', 'unknown'],
  ])('reads %s as %s', (value, expected) => {
    expect(person(imported(['0 @I1@ INDI', `1 SEX ${value}`]), 'I1').sex).toBe(expected)
  })

  it('reads a missing sex as unknown', () => {
    expect(person(imported(['0 @I1@ INDI']), 'I1').sex).toBe('unknown')
  })

  it('reads an unrecognised sex as unknown, with a warning', () => {
    const result = imported(['0 @I1@ INDI', '1 SEX N'])
    expect(person(result, 'I1').sex).toBe('unknown')
    expect(result.warnings).toEqual([
      { code: 'unrecognised-value', tag: 'SEX', gedcomId: 'I1', lineNumber: 6 },
    ])
  })
})

// --- Events and attributes ---

describe('person events', () => {
  it.each([
    ['BIRT', 'birth'],
    ['CHR', 'christening'],
    ['BAPM', 'baptism'],
    ['ADOP', 'adoption'],
    ['DEAT', 'death'],
    ['BURI', 'burial'],
    ['CREM', 'cremation'],
    ['CENS', 'census'],
    ['RESI', 'residence'],
    ['EMIG', 'emigration'],
    ['IMMI', 'immigration'],
    ['NATU', 'naturalisation'],
    ['GRAD', 'graduation'],
    ['RETI', 'retirement'],
    ['PROB', 'probate'],
    ['WILL', 'will'],
  ])('reads %s as %s', (tag, type) => {
    const result = imported(['0 @I1@ INDI', `1 ${tag}`, '2 DATE 1900'])
    expect(person(result, 'I1').events?.[0]).toMatchObject({ type, date: { kind: 'date' } })
  })

  it.each([
    ['CONF', 'Confirmation'],
    ['FCOM', 'First communion'],
    ['BARM', 'Bar mitzvah'],
    ['BASM', 'Bat mitzvah'],
    ['BLES', 'Blessing'],
    ['CHRA', 'Adult christening'],
    ['ORDN', 'Ordination'],
  ])('reads %s as a custom event labelled %s', (tag, label) => {
    const result = imported(['0 @I1@ INDI', `1 ${tag}`])
    expect(person(result, 'I1').events).toEqual([{ type: 'custom', label }])
  })

  it('reads EVEN with its TYPE as the label, or "Event" without one', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 EVEN',
      '2 TYPE Apprenticeship',
      '2 DATE 1815',
      '1 EVEN Moved to the coast',
    ])
    expect(person(result, 'I1').events).toEqual([
      {
        type: 'custom',
        label: 'Apprenticeship',
        date: expect.objectContaining({ original: '1815' }) as unknown,
      },
      { type: 'custom', label: 'Event', description: 'Moved to the coast' },
    ])
  })

  it('reads the details of an event', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 DEAT Y',
      '2 TYPE Drowned',
      '2 DATE ABT 1780',
      '2 PLAC Little Mossbury, Quarrel County, Esterland',
      '3 MAP',
      '4 LATI N45.1234',
      '4 LONG W12.3456',
      '2 AGE 74y',
      '2 CAUS Fever',
    ])
    expect(person(result, 'I1').events).toEqual([
      {
        type: 'death',
        description: 'Drowned',
        date: expect.objectContaining({ kind: 'about', original: 'ABT 1780' }) as unknown,
        place: {
          name: 'Little Mossbury, Quarrel County, Esterland',
          latitude: 45.1234,
          longitude: -12.3456,
        },
        age: '74y',
        cause: 'Fever',
      },
    ])
  })

  it.each([
    ['S33.5', 'E151.25', -33.5, 151.25],
    ['12.5', '-7', 12.5, -7],
  ])('reads coordinates %s %s', (latitude, longitude, expectedLatitude, expectedLongitude) => {
    const result = imported([
      '0 @I1@ INDI',
      '1 BIRT',
      '2 PLAC Somewhere',
      '3 MAP',
      `4 LATI ${latitude}`,
      `4 LONG ${longitude}`,
    ])
    expect(person(result, 'I1').events?.[0]?.place).toEqual({
      name: 'Somewhere',
      latitude: expectedLatitude,
      longitude: expectedLongitude,
    })
  })

  it("adds GEDCOM 7's PHRASE to the date", () => {
    const result = imported(
      ['0 @I1@ INDI', '1 DEAT', '2 DATE 1915', '3 PHRASE In the long frost'],
      '7.0',
    )
    expect(person(result, 'I1').events?.[0]?.date).toMatchObject({
      kind: 'date',
      phrase: 'In the long frost',
    })
  })

  it('keeps an unreadable date as a phrase, with a warning', () => {
    const result = imported(['0 @I1@ INDI', '1 BIRT', '2 DATE spring 1900'])
    expect(person(result, 'I1').events?.[0]?.date).toMatchObject({
      kind: 'phrase',
      phrase: 'spring 1900',
    })
    expect(result.warnings).toEqual([
      { code: 'unrecognised-date', tag: 'DATE', gedcomId: 'I1', lineNumber: 7 },
    ])
  })

  it('keeps unmapped event structures raw on the event', () => {
    const result = imported(['0 @I1@ INDI', '1 BIRT', '2 AGNC Parish', '2 NOTE Born at home'])
    expect(person(result, 'I1').events?.[0]?.raw).toEqual([
      { tag: 'AGNC', value: 'Parish', children: [] },
      { tag: 'NOTE', value: 'Born at home', children: [] },
    ])
  })
})

describe('attributes', () => {
  it.each([
    ['OCCU', 'occupation'],
    ['EDUC', 'education'],
    ['RELI', 'religion'],
    ['NATI', 'nationality'],
    ['TITL', 'title'],
    ['DSCR', 'physical-description'],
  ])('reads %s as %s', (tag, type) => {
    const result = imported(['0 @I1@ INDI', `1 ${tag} Some value`])
    expect(person(result, 'I1').attributes).toEqual([{ type, value: 'Some value' }])
  })

  it.each([
    ['FACT', 'Hobby', ['2 TYPE Hobby']],
    ['CAST', 'Caste', []],
    ['NCHI', 'Number of children', []],
    ['NMR', 'Number of marriages', []],
    ['PROP', 'Property', []],
  ])('reads %s as a custom attribute labelled %s', (tag, label, extra) => {
    const result = imported(['0 @I1@ INDI', `1 ${tag} Some value`, ...extra])
    expect(person(result, 'I1').attributes).toEqual([
      { type: 'custom', label, value: 'Some value' },
    ])
  })

  it('reads the date and place of an attribute', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 OCCU Miller',
      '2 DATE FROM 1750 TO 1785',
      '2 PLAC Mossbury Mill',
    ])
    expect(person(result, 'I1').attributes).toEqual([
      {
        type: 'occupation',
        value: 'Miller',
        date: expect.objectContaining({ kind: 'period' }) as unknown,
        place: { name: 'Mossbury Mill' },
      },
    ])
  })

  it('keeps an attribute with no value raw', () => {
    const result = imported(['0 @I1@ INDI', '1 OCCU', '2 DATE 1900'])
    expect(person(result, 'I1').attributes).toBeUndefined()
    expect(person(result, 'I1').raw?.[0]?.tag).toBe('OCCU')
  })
})

describe('structures kept raw on a person', () => {
  it.each([
    '_UID 1234',
    'RESN privacy',
    'ASSO @I2@',
    'OBJE @M1@',
    'NOTE A note',
    'SOUR @S1@',
    'IDNO 123',
    'SSN 123',
    'BAPL',
    '_MILT',
  ])('keeps %s', (line) => {
    const result = imported([
      '0 @I1@ INDI',
      `1 ${line}`,
      '0 @I2@ INDI',
      '0 @M1@ OBJE',
      '0 @S1@ SOUR',
    ])
    expect(person(result, 'I1').raw?.[0]?.tag).toBe(line.split(' ')[0])
  })
})

// --- Families ---

describe('families', () => {
  const couple = [
    '0 @I1@ INDI',
    '1 FAMS @F1@',
    '0 @I2@ INDI',
    '1 FAMS @F1@',
    '0 @I3@ INDI',
    '1 FAMC @F1@',
    '0 @I4@ INDI',
    '1 FAMC @F1@',
  ]

  it('reads partners in order (HUSB, then WIFE) and children in order', () => {
    const result = imported([
      ...couple,
      '0 @F1@ FAM',
      '1 WIFE @I2@',
      '1 HUSB @I1@',
      '1 CHIL @I4@',
      '1 CHIL @I3@',
    ])
    expect(family(result, 'F1')).toMatchObject({
      partners: [idOf(result, 'I1'), idOf(result, 'I2')],
      children: [{ personId: idOf(result, 'I4') }, { personId: idOf(result, 'I3') }],
    })
  })

  it('ignores @VOID@', () => {
    const result = imported(
      ['0 @I1@ INDI', '1 FAMS @F1@', '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @VOID@'],
      '7.0',
    )
    expect(family(result, 'F1').partners).toEqual([idOf(result, 'I1')])
    expect(result.warnings).toEqual([])
  })

  it.each([
    ['MARR', 'marriage'],
    ['DIV', 'divorce'],
    ['ENGA', 'engagement'],
    ['ANUL', 'annulment'],
  ])('reads the family event %s as %s', (tag, type) => {
    const result = imported(['0 @F1@ FAM', `1 ${tag}`, '2 DATE 1900'])
    expect(family(result, 'F1').events?.[0]).toMatchObject({ type })
  })

  it.each([
    ['MARB', 'Marriage banns'],
    ['MARC', 'Marriage contract'],
    ['MARL', 'Marriage licence'],
    ['MARS', 'Marriage settlement'],
    ['DIVF', 'Divorce filed'],
  ])('reads %s as a custom family event labelled %s', (tag, label) => {
    expect(family(imported(['0 @F1@ FAM', `1 ${tag}`]), 'F1').events).toEqual([
      { type: 'custom', label },
    ])
  })

  it('keeps unmapped family structures raw', () => {
    const result = imported(['0 @F1@ FAM', '1 NCHI 3', '1 _UID 1234', '1 NOTE A note'])
    expect(family(result, 'F1').raw?.map((raw) => raw.tag)).toEqual(['NCHI', '_UID', 'NOTE'])
  })
})

describe('child relationships', () => {
  const parents = ['0 @I1@ INDI', '1 FAMS @F1@', '0 @I2@ INDI', '1 FAMS @F1@']
  const familyWith = (childLines: string[], famLines: string[] = ['1 CHIL @I3@']) =>
    imported([
      ...parents,
      '0 @I3@ INDI',
      ...childLines,
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 WIFE @I2@',
      ...famLines,
    ])

  const relationships = (result: ImportedPeopleAndFamilies) =>
    family(result, 'F1').children[0]?.relationships

  it('stores nothing for a birth child', () => {
    expect(relationships(familyWith(['1 FAMC @F1@', '2 PEDI birth']))).toBeUndefined()
    expect(relationships(familyWith(['1 FAMC @F1@']))).toBeUndefined()
  })

  it.each([
    ['adopted', 'adopted'],
    ['foster', 'foster'],
    ['step', 'step'],
    ['sealing', 'other'],
    ['ADOPTED', 'adopted'],
    ['OTHER', 'other'],
  ])('applies PEDI %s to both partners as %s', (pedi, expected) => {
    const result = familyWith(['1 FAMC @F1@', `2 PEDI ${pedi}`])
    expect(relationships(result)).toEqual({
      [idOf(result, 'I1')]: expected,
      [idOf(result, 'I2')]: expected,
    })
  })

  it('reads an unrecognised PEDI as other, with a warning', () => {
    const result = familyWith(['1 FAMC @F1@', '2 PEDI guardian'])
    expect(relationships(result)).toEqual({
      [idOf(result, 'I1')]: 'other',
      [idOf(result, 'I2')]: 'other',
    })
    expect(codes(result)).toEqual(['unrecognised-value'])
  })

  it('reads _FREL and _MREL for each partner, overriding PEDI', () => {
    const result = familyWith(
      ['1 FAMC @F1@', '2 PEDI adopted'],
      ['1 CHIL @I3@', '2 _FREL Adopted', '2 _MREL Natural'],
    )
    expect(relationships(result)).toEqual({ [idOf(result, 'I1')]: 'adopted' })
  })

  it.each([
    ['Natural', undefined],
    ['Birth', undefined],
    ['Adopted', 'adopted'],
    ['Step', 'step'],
    ['Stepchild', 'step'],
    ['Foster', 'foster'],
    ['Unknown', 'unknown'],
    ['Guardian', 'other'],
    ['Sealed', 'other'],
  ])('reads _MREL %s', (value, expected) => {
    const result = familyWith(['1 FAMC @F1@'], ['1 CHIL @I3@', `2 _MREL ${value}`])
    expect(relationships(result)?.[idOf(result, 'I2')]).toBe(expected)
  })

  it.each([
    ['HUSB', { I1: 'adopted' }],
    ['WIFE', { I2: 'adopted' }],
    ['BOTH', { I1: 'adopted', I2: 'adopted' }],
  ])('limits an adoption to the partner named in ADOP.FAMC.ADOP %s', (who, expected) => {
    const result = familyWith([
      '1 ADOP',
      '2 FAMC @F1@',
      `3 ADOP ${who}`,
      '1 FAMC @F1@',
      '2 PEDI adopted',
    ])
    const byId = Object.fromEntries(
      Object.entries(expected).map(([gedcomId, type]) => [idOf(result, gedcomId), type]),
    )
    expect(relationships(result)).toEqual(byId)
  })
})

describe('family problems', () => {
  it('keeps the first of two HUSB lines, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMS @F1@',
      '0 @I2@ INDI',
      '1 FAMS @F1@',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 HUSB @I2@',
    ])
    expect(family(result, 'F1').partners).toEqual([idOf(result, 'I1')])
    expect(result.warnings).toEqual([
      { code: 'extra-partner', tag: 'HUSB', gedcomId: 'F1', lineNumber: 11 },
    ])
  })

  it('keeps one partner when HUSB and WIFE are the same person, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMS @F1@',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 WIFE @I1@',
    ])
    expect(family(result, 'F1').partners).toEqual([idOf(result, 'I1')])
    expect(codes(result)).toEqual(['partner-twice'])
  })

  it('drops a child who is also a partner, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMS @F1@',
      '1 FAMC @F1@',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 CHIL @I1@',
    ])
    expect(family(result, 'F1').children).toEqual([])
    expect(codes(result)).toEqual(['child-is-partner'])
  })

  it('keeps a child listed twice once, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMC @F1@',
      '0 @F1@ FAM',
      '1 CHIL @I1@',
      '1 CHIL @I1@',
    ])
    expect(family(result, 'F1').children).toHaveLength(1)
    expect(codes(result)).toEqual(['child-twice'])
  })

  it('links a child listed only in the family, with a warning', () => {
    const result = imported(['0 @I1@ INDI', '0 @F1@ FAM', '1 CHIL @I1@'])
    expect(family(result, 'F1').children).toEqual([{ personId: idOf(result, 'I1') }])
    expect(result.warnings).toEqual([
      { code: 'one-sided-link', tag: 'CHIL', gedcomId: 'F1', lineNumber: 7 },
    ])
  })

  it('links a child listed only on the person, at the end, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMC @F1@',
      '0 @I2@ INDI',
      '1 FAMC @F1@',
      '2 PEDI adopted',
      '0 @F1@ FAM',
      '1 CHIL @I1@',
    ])
    expect(family(result, 'F1').children.map((child) => child.personId)).toEqual([
      idOf(result, 'I1'),
      idOf(result, 'I2'),
    ])
    expect(family(result, 'F1').children[1]?.relationships).toBeUndefined()
    expect(result.warnings).toEqual([
      { code: 'one-sided-link', tag: 'FAMC', gedcomId: 'I2', lineNumber: 8 },
    ])
  })

  it('links partners listed on only one side, with a warning each, in line order', () => {
    const result = imported([
      '0 @I1@ INDI',
      '0 @I2@ INDI',
      '1 FAMS @F1@',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
    ])
    expect(family(result, 'F1').partners).toEqual([idOf(result, 'I1'), idOf(result, 'I2')])
    expect(result.warnings).toEqual([
      { code: 'one-sided-link', tag: 'FAMS', gedcomId: 'I2', lineNumber: 7 },
      { code: 'one-sided-link', tag: 'HUSB', gedcomId: 'F1', lineNumber: 9 },
    ])
  })

  it('drops a link to a missing record, saying which kind of link it was', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 FAMC @F9@',
      '0 @F1@ FAM',
      '1 HUSB @I9@',
      '1 CHIL @F1@',
    ])
    expect(family(result, 'F1')).toMatchObject({ partners: [], children: [] })
    expect(result.warnings).toEqual([
      { code: 'dropped-link', tag: 'FAMC', gedcomId: 'I1', lineNumber: 6 },
      { code: 'dropped-link', tag: 'HUSB', gedcomId: 'F1', lineNumber: 8 },
      { code: 'dropped-link', tag: 'CHIL', gedcomId: 'F1', lineNumber: 9 },
    ])
  })
})

// --- Safety ---

describe('warnings and limits', () => {
  it('shortens over-long text to fit the model, with a warning', () => {
    const long = 'x'.repeat(SHORT_TEXT + 10)
    const result = imported(['0 @I1@ INDI', `1 NAME ${long}`])
    expect(person(result, 'I1').names[0]?.given).toHaveLength(SHORT_TEXT)
    expect(result.warnings).toEqual([
      { code: 'text-shortened', tag: 'NAME', gedcomId: 'I1', lineNumber: 6 },
    ])
  })

  it('never puts text from the file into a warning', () => {
    const secret = 'Quillsecret'
    const result = imported([
      `0 @I1@ INDI`,
      `1 SEX ${secret}`,
      `1 BIRT`,
      `2 DATE ${secret} 1900`,
      `1 FAMC @F1@`,
      `2 PEDI ${secret}`,
      `1 FAMS @F9@`,
      `0 @F1@ FAM`,
      `1 HUSB @I1@`,
      `1 CHIL @I1@`,
      `2 _FREL ${secret}`,
    ])
    expect(result.warnings.length).toBeGreaterThan(4)
    for (const warning of result.warnings) {
      expect(JSON.stringify(warning)).not.toContain(secret)
      expect(
        Object.keys(warning).every((key) =>
          ['code', 'tag', 'gedcomId', 'lineNumber'].includes(key),
        ),
      ).toBe(true)
    }
  })
})

// --- The sample families ---

describe('the GEDCOM 5.5.1 sample family', () => {
  const result = fixture('sample-family-5.5.1.ged')
  const id = (gedcomId: string) => idOf(result, gedcomId)

  it('imports every person and family with no warnings, and all of them are valid', () => {
    expect(result.people).toHaveLength(40)
    expect(result.families).toHaveLength(15)
    expect(result.warnings).toEqual([])
    for (const record of result.people)
      expect(personSchema.safeParse(record).success, record.gedcomId).toBe(true)
    for (const record of result.families)
      expect(familySchema.safeParse(record).success, record.gedcomId).toBe(true)
  })

  it('reads the per-partner relationships', () => {
    const f8 = family(result, 'F8')
    const childOf = (gedcomId: string) =>
      f8.children.find((child) => child.personId === id(gedcomId))
    expect(childOf('I19')?.relationships).toEqual({ [id('I16')]: 'adopted' })
    expect(childOf('I20')?.relationships).toEqual({ [id('I15')]: 'step' })
    expect(childOf('I21')?.relationships).toBeUndefined()
    expect(family(result, 'F5').children[0]).toEqual({
      personId: id('I40'),
      relationships: { [id('I5')]: 'step' },
    })
    expect(family(result, 'F10').children[0]?.relationships).toEqual({
      [id('I14')]: 'foster',
      [id('I25')]: 'foster',
    })
  })

  it('reads the same-sex couple and the families with one parent', () => {
    expect(family(result, 'F10').partners).toEqual([id('I14'), id('I25')])
    expect(family(result, 'F9').partners).toEqual([id('I16')])
    expect(family(result, 'F15').partners).toEqual([id('I9')])
  })

  it('reads names, events and attributes', () => {
    expect(person(result, 'I7').names.map((name) => [name.type, name.surname])).toEqual([
      ['birth', 'Bramblewick'],
      ['married', 'Quillfeather'],
    ])
    expect(person(result, 'I24').names[0]).toMatchObject({
      given: 'Zoë',
      surnamePrefix: 'de',
      surname: 'Larkspur',
    })
    expect(person(result, 'I1').events?.[0]?.place).toMatchObject({
      latitude: 45.1234,
      longitude: -12.3456,
    })
    expect(person(result, 'I4').events?.[1]).toMatchObject({ type: 'death', age: '74y' })
    expect(person(result, 'I28').events?.[1]).toMatchObject({
      type: 'custom',
      label: 'Apprenticeship',
    })
    expect(person(result, 'I5').attributes?.[0]).toMatchObject({
      type: 'occupation',
      value: 'Miller',
    })
    expect(family(result, 'F7').events?.map((event) => event.type)).toEqual(['marriage', 'divorce'])
  })

  it('keeps what it does not map yet as raw GEDCOM', () => {
    expect(person(result, 'I1').raw?.map((raw) => raw.tag)).toEqual(['_UID'])
    expect(person(result, 'I28').raw?.map((raw) => raw.tag)).toEqual(['_UID', 'ASSO'])
    expect(person(result, 'I36').raw?.map((raw) => raw.tag)).toEqual(['RESN'])
  })
})

describe('the GEDCOM 7.0 sample family', () => {
  const result = fixture('sample-family-7.0.ged')
  const id = (gedcomId: string) => idOf(result, gedcomId)

  it('imports every person and family with no warnings, and all of them are valid', () => {
    expect(result.people).toHaveLength(10)
    expect(result.families).toHaveLength(5)
    expect(result.warnings).toEqual([])
    for (const record of result.people)
      expect(personSchema.safeParse(record).success, record.gedcomId).toBe(true)
    for (const record of result.families)
      expect(familySchema.safeParse(record).success, record.gedcomId).toBe(true)
  })

  it('reads adoption by both partners, a relationship of another kind and an unrecorded partner', () => {
    const f3 = family(result, 'F3')
    expect(f3.children).toEqual([
      { personId: id('I5'), relationships: { [id('I4')]: 'adopted', [id('I6')]: 'adopted' } },
      { personId: id('I7'), relationships: { [id('I4')]: 'other', [id('I6')]: 'other' } },
    ])
    expect(family(result, 'F2').partners).toEqual([id('I3')])
  })

  it('reads sex X, a custom fact and a date phrase', () => {
    expect(person(result, 'I4')).toMatchObject({
      sex: 'other',
      attributes: [{ type: 'custom', label: 'Hobby', value: 'Collector of buttons' }],
    })
    expect(person(result, 'I1').events?.[1]?.date).toMatchObject({
      phrase: 'In the winter of the long frost',
    })
  })
})
