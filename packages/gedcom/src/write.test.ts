import {
  parseDate,
  type Citation,
  type Family,
  type GenealogicalDate,
  type Media,
  type Person,
  type Source,
} from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { importGedcom, type ImportedTree } from './import.ts'
import { readGedcom } from './read.ts'
import { fixture, uuid } from './test-helpers.ts'
import { gedcomLines, writeGedcom, type TreeToWrite } from './write.ts'

// --- Helpers ---

/** People are uuid(1–99), families uuid(101–199), sources uuid(201–299) and media uuid(301–399). */
function personRecord(n: number, fields: Partial<Person> = {}): Person {
  return { id: uuid(n), sex: 'unknown', names: [], version: 1, ...fields }
}

function familyRecord(n: number, fields: Partial<Family> = {}): Family {
  return { id: uuid(100 + n), partners: [], children: [], version: 1, ...fields }
}

function sourceRecord(n: number, fields: Partial<Source> = {}): Source {
  return { id: uuid(200 + n), title: `Source ${n}`, version: 1, ...fields }
}

/** A photo whose file is uuid(400 + n). */
function photoRecord(n: number, fields: Partial<Media> = {}): Media {
  return {
    id: uuid(300 + n),
    fileId: uuid(400 + n),
    format: 'jpeg',
    size: 9,
    width: 300,
    height: 200,
    version: 1,
    ...fields,
  }
}

function tree(parts: Partial<TreeToWrite>): TreeToWrite {
  return { people: [], families: [], sources: [], otherRecords: [], media: [], ...parts }
}

const date = (text: string): GenealogicalDate => parseDate(text).date

function text(parts: Partial<TreeToWrite>): string {
  return new TextDecoder().decode(writeGedcom(tree(parts)))
}

function lines(parts: Partial<TreeToWrite>): string[] {
  return text(parts).split('\n').slice(0, -1)
}

/** The `_UID` line export writes for a test record's ID (#194). */
const OWN_UID = /^1 _UID 00000000000040008000\d{12}$/

/**
 * The lines of one record, from its level 0 line to the next, without the `_UID` line export
 * adds for the record's own ID, which the record IDs tests check.
 */
function record(parts: Partial<TreeToWrite>, xref: string): string[] {
  return recordWithUid(parts, xref).filter((line) => !OWN_UID.test(line))
}

function recordWithUid(parts: Partial<TreeToWrite>, xref: string): string[] {
  const all = lines(parts)
  const start = all.findIndex((line) => line.startsWith(`0 @${xref}@ `))
  if (start === -1) throw new Error(`no record ${xref}`)
  const end = all.findIndex((line, index) => index > start && line.startsWith('0 '))
  return all.slice(start, end)
}

/**
 * Writes a tree and imports it again. New IDs start at uuid(901), so they can't match the
 * first import's by chance: records keep their IDs only through `_UID` (#194).
 */
function reimported(exported: TreeToWrite, ownMedia?: ReadonlySet<string>): ImportedTree {
  const result = readGedcom(writeGedcom(exported))
  if (!result.ok) throw new Error(result.error)
  let next = 900
  return importGedcom(result.file, { newId: () => uuid(++next), ...(ownMedia && { ownMedia }) })
}

const bytes = (line: string) => new TextEncoder().encode(line).length

/**
 * A tree with record IDs replaced by their kind and position, GEDCOM IDs left out and dates
 * without the text they were read from, so two imports of the same family can be compared.
 */
function comparable(imported: ImportedTree): unknown {
  const labels = new Map<string, string>()
  imported.people.forEach((person, index) => labels.set(person.id, `person ${index}`))
  imported.families.forEach((family, index) => labels.set(family.id, `family ${index}`))
  imported.sources.forEach((source, index) => labels.set(source.id, `source ${index}`))
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip)
    if (typeof value === 'string') return labels.get(value) ?? value
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'gedcomId' && key !== 'original')
        .map(([key, child]) => [labels.get(key) ?? key, strip(child)]),
    )
  }
  const { people, families, sources, otherRecords } = imported
  return strip({ people, families, sources, otherRecords })
}

// --- The file ---

describe('the file', () => {
  it('has a GEDCOM 5.5.1 header, a submitter and a trailer', () => {
    expect(text({})).toBe(
      [
        '0 HEAD',
        '1 SOUR DENDROGENY',
        '2 NAME Dendrogeny',
        '1 GEDC',
        '2 VERS 5.5.1',
        '2 FORM LINEAGE-LINKED',
        '1 CHAR UTF-8',
        '1 SUBM @U1@',
        '0 @U1@ SUBM',
        '1 NAME Unknown',
        '0 TRLR',
        '',
      ].join('\n'),
    )
  })

  it('is UTF-8 with LF line endings and no byte-order mark, until the manual check says otherwise', () => {
    const written = writeGedcom(tree({ people: [personRecord(1, { names: [{ given: 'Zoë' }] })] }))
    expect(written[0]).toBe('0'.charCodeAt(0))
    expect(new TextDecoder().decode(written)).not.toContain('\r')
    expect(new TextDecoder().decode(written)).toContain('1 NAME Zoë //')
  })

  it('reads back as GEDCOM 5.5.1 with no problems', () => {
    const result = readGedcom(writeGedcom(tree({ people: [personRecord(1)] })))
    expect(result).toMatchObject({ ok: true, file: { version: '5.5.1', encoding: 'UTF-8' } })
    expect(result.ok && result.file.problems).toEqual([])
  })

  it('points the header at a submitter record kept from the import, instead of making one', () => {
    const written = lines({
      otherRecords: [
        {
          tag: 'SUBM',
          xref: 'U7',
          children: [{ tag: 'NAME', value: 'Fixture Author', children: [] }],
        },
      ],
    })
    expect(written).toContain('1 SUBM @U7@')
    expect(written).toContain('0 @U7@ SUBM')
    expect(written.filter((line) => line.endsWith(' SUBM'))).toHaveLength(1)
  })
})

// --- Record IDs ---

describe('record IDs', () => {
  it("keeps each record's GEDCOM ID", () => {
    const written = lines({
      people: [personRecord(1, { gedcomId: 'I23' })],
      families: [familyRecord(1, { gedcomId: 'F4' })],
      sources: [sourceRecord(1, { gedcomId: 'S9' })],
    })
    expect(written).toEqual(expect.arrayContaining(['0 @I23@ INDI', '0 @F4@ FAM', '0 @S9@ SOUR']))
  })

  it('makes IDs for records with none, a taken one or one that 5.5.1 does not allow', () => {
    const written = lines({
      people: [
        personRecord(1, { gedcomId: 'I2' }),
        personRecord(2),
        personRecord(3, { gedcomId: 'I2' }),
        personRecord(4, { gedcomId: 'I 4' }),
        personRecord(5, { gedcomId: 'I123456789012345678901' }),
      ],
      families: [familyRecord(1)],
      sources: [sourceRecord(1, { gedcomId: 'I1' })],
    })
    expect(written.filter((line) => line.startsWith('0 @'))).toEqual([
      '0 @I2@ INDI',
      '0 @I3@ INDI',
      '0 @I4@ INDI',
      '0 @I5@ INDI',
      '0 @I6@ INDI',
      '0 @F1@ FAM',
      '0 @I1@ SOUR',
      '0 @U1@ SUBM',
    ])
  })

  it('ends each person, family and source with its ID as _UID, in 32 upper-case hex digits (#194)', () => {
    const parts = {
      people: [personRecord(1, { gedcomId: 'I1', names: [{ given: 'Ann' }] })],
      families: [familyRecord(1, { gedcomId: 'F1', partners: [uuid(1)] })],
      sources: [sourceRecord(1, { gedcomId: 'S1' })],
    }
    expect(recordWithUid(parts, 'I1').at(-1)).toBe('1 _UID 00000000000040008000000000000001')
    expect(recordWithUid(parts, 'F1').at(-1)).toBe('1 _UID 00000000000040008000000000000101')
    expect(recordWithUid(parts, 'S1').at(-1)).toBe('1 _UID 00000000000040008000000000000201')
    // Records kept raw, such as the submitter, have no ID of their own to write.
    expect(lines(parts).filter((line) => line.startsWith('1 _UID'))).toHaveLength(3)
  })

  it("writes another program's _UID back too, before the record's own", () => {
    const other = '0A9B8C7D6E5F40312A3B4C5D6E7F8091'
    const written = recordWithUid(
      {
        people: [
          personRecord(1, { gedcomId: 'I1', raw: [{ tag: '_UID', value: other, children: [] }] }),
        ],
      },
      'I1',
    )
    expect(written.slice(-2)).toEqual([
      `1 _UID ${other}`,
      '1 _UID 00000000000040008000000000000001',
    ])
  })

  it('keeps the ID of a person others were merged into, with theirs after it (#201)', () => {
    const former = '55555555555545558555000000000002'
    const people = [
      personRecord(1, { gedcomId: 'I1', raw: [{ tag: '_UID', value: former, children: [] }] }),
    ]
    expect(recordWithUid({ people }, 'I1').slice(-2)).toEqual([
      '1 _UID 00000000000040008000000000000001',
      `1 _UID ${former}`,
    ])
    const [again] = reimported(tree({ people })).people
    expect(again?.id).toBe(uuid(1))
    expect(again?.raw).toEqual([{ tag: '_UID', value: former, children: [] }])
  })

  it('points raw links and repositories at the new ID of a record whose ID changed', () => {
    const long = 'R123456789012345678901'
    const written = lines({
      people: [
        personRecord(1, {
          gedcomId: 'I123456789012345678901',
          raw: [{ tag: 'ASSO', pointer: 'I123456789012345678901', children: [] }],
        }),
      ],
      sources: [sourceRecord(1, { repository: { gedcomId: long, name: 'Record Office' } })],
      otherRecords: [{ tag: 'REPO', xref: long, children: [] }],
    })
    expect(written).toEqual(
      expect.arrayContaining(['0 @I1@ INDI', '1 ASSO @I1@', '1 REPO @R1@', '0 @R1@ REPO']),
    )
  })
})

// --- Text ---

describe('text values', () => {
  it('writes a short value on one line, and no space after a tag with no value', () => {
    expect(gedcomLines(1, { tag: 'NOTE', value: 'Hello' })).toEqual(['1 NOTE Hello'])
    expect(gedcomLines(1, { tag: 'BIRT' })).toEqual(['1 BIRT'])
    expect(gedcomLines(0, { tag: 'INDI', xref: 'I1' })).toEqual(['0 @I1@ INDI'])
    expect(gedcomLines(1, { tag: 'FAMC', pointer: 'F1' })).toEqual(['1 FAMC @F1@'])
  })

  it('writes line breaks as CONT, including empty lines and Windows line breaks', () => {
    expect(gedcomLines(1, { tag: 'NOTE', value: 'One\n\nTwo\r\nThree' })).toEqual([
      '1 NOTE One',
      '2 CONT',
      '2 CONT Two',
      '2 CONT Three',
    ])
  })

  it('keeps a line of exactly 255 bytes whole and continues a longer one with CONC', () => {
    const fits = 'x'.repeat(255 - '1 NOTE '.length)
    expect(gedcomLines(1, { tag: 'NOTE', value: fits })).toEqual([`1 NOTE ${fits}`])
    expect(gedcomLines(1, { tag: 'NOTE', value: `${fits}y` })).toEqual([
      `1 NOTE ${fits}`,
      '2 CONC y',
    ])
  })

  it.each([
    ['accented letters', 'é'],
    ['accents written as separate marks', 'e\u0301'],
    ['emoji', '👋'],
    ['emoji made of several characters', '👨‍👩‍👧'],
  ])('counts bytes, not letters, and never splits one of the %s', (_, letter) => {
    const value = letter.repeat(150)
    const written = gedcomLines(1, { tag: 'NOTE', value })
    expect(written.length).toBeGreaterThan(1)
    for (const line of written) {
      expect(bytes(line)).toBeLessThanOrEqual(255)
      const part = line.replace(/^\d (NOTE|CONC) /, '')
      expect(part).toBe(letter.repeat(part.length / letter.length))
    }
    expect(written.map((line) => line.replace(/^\d (NOTE|CONC) /, '')).join('')).toBe(value)
  })

  it('splits between two letters, not next to a space', () => {
    const value = `${'word '.repeat(100)}end`
    const written = gedcomLines(1, { tag: 'NOTE', value })
    expect(written.length).toBeGreaterThan(1)
    for (const line of written) {
      expect(line).not.toMatch(/ $/)
      expect(line).not.toMatch(/^2 CONC {2}/)
    }
    expect(written.map((line) => line.replace(/^\d (NOTE|CONC) /, '')).join('')).toBe(value)
  })

  it("escapes @ as @@, but not in a date's calendar escape", () => {
    expect(gedcomLines(1, { tag: 'NOTE', value: 'Write to me @ home, or @@ work' })).toEqual([
      '1 NOTE Write to me @@ home, or @@@@ work',
    ])
    expect(gedcomLines(2, { tag: 'DATE', value: '@#DJULIAN@ 2 SEP 1752' })).toEqual([
      '2 DATE @#DJULIAN@ 2 SEP 1752',
    ])
  })

  it('reads back every note it writes', () => {
    const notes = [
      `Zoë 👨‍👩‍👧 wrote this @ home.\n\n${'Long line of text. '.repeat(40)}The end.`,
      'é'.repeat(300),
      ' Spaces around the edges are trimmed on import ',
    ]
    const back = reimported(tree({ people: [personRecord(1, { notes })] }))
    expect(back.people[0]?.notes).toEqual([...notes.slice(0, 2), notes[2]?.trim()])
  })
})

// --- People ---

describe('people', () => {
  it('writes names with their parts and type', () => {
    const person = personRecord(1, {
      gedcomId: 'I1',
      names: [
        {
          type: 'birth',
          prefix: 'Rev.',
          given: 'Silas',
          surnamePrefix: 'de',
          surname: 'Larkspur',
          suffix: 'Esq.',
          nickname: 'Si',
        },
        { given: 'Wren' },
        { nickname: 'Gid' },
        { surname: 'Quillfeather', type: 'other' },
      ],
    })
    expect(record({ people: [person] }, 'I1')).toEqual([
      '0 @I1@ INDI',
      '1 NAME Rev. Silas /de Larkspur/ Esq.',
      '2 TYPE birth',
      '2 NPFX Rev.',
      '2 GIVN Silas',
      '2 NICK Si',
      '2 SPFX de',
      '2 SURN Larkspur',
      '2 NSFX Esq.',
      '1 NAME Wren //',
      '2 GIVN Wren',
      '1 NAME //',
      '2 NICK Gid',
      '1 NAME /Quillfeather/',
      '2 TYPE other',
      '2 SURN Quillfeather',
      '1 SEX U',
    ])
  })

  it.each([
    ['male', 'M'],
    ['female', 'F'],
    ['other', 'X'],
    ['unknown', 'U'],
  ] as const)('writes sex %s as %s', (sex, letter) => {
    expect(record({ people: [personRecord(1, { gedcomId: 'I1', sex })] }, 'I1')).toContain(
      `1 SEX ${letter}`,
    )
  })

  it('writes events with their date, place, coordinates, age, cause and description', () => {
    const person = personRecord(1, {
      gedcomId: 'I1',
      events: [
        {
          type: 'birth',
          date: date('15 MAR 1700/01'),
          place: { name: 'Little Mossbury', latitude: 45.1234, longitude: -12.3456 },
        },
        { type: 'death', age: '74y', cause: 'Fever', description: 'Drowned' },
        { type: 'custom', label: 'Apprenticeship', description: 'To a weaver', date: date('1815') },
        { type: 'custom', label: 'Confirmation', date: date('1712') },
        { type: 'custom', label: 'Event' },
      ],
    })
    expect(record({ people: [person] }, 'I1').slice(2)).toEqual([
      '1 BIRT',
      '2 DATE 15 MAR 1700/01',
      '2 PLAC Little Mossbury',
      '3 MAP',
      '4 LATI N45.1234',
      '4 LONG W12.3456',
      '1 DEAT Y',
      '2 TYPE Drowned',
      '2 AGE 74y',
      '2 CAUS Fever',
      '1 EVEN To a weaver',
      '2 TYPE Apprenticeship',
      '2 DATE 1815',
      '1 CONF',
      '2 DATE 1712',
      '1 EVEN',
      '2 TYPE Event',
    ])
  })

  it('writes attributes with their value', () => {
    const person = personRecord(1, {
      gedcomId: 'I1',
      attributes: [
        { type: 'occupation', value: 'Miller', date: date('FROM 1750 TO 1785') },
        { type: 'custom', label: 'Hobby', value: 'Collector of buttons' },
        { type: 'custom', label: 'Number of children', value: '3' },
      ],
    })
    expect(record({ people: [person] }, 'I1').slice(2)).toEqual([
      '1 OCCU Miller',
      '2 DATE FROM 1750 TO 1785',
      '1 FACT Collector of buttons',
      '2 TYPE Hobby',
      '1 NCHI 3',
    ])
  })

  it('writes notes and citations, and puts kept raw GEDCOM back in its place', () => {
    const source = sourceRecord(1, { gedcomId: 'S1' })
    const citation: Citation = {
      sourceId: source.id,
      page: 'Folio 3',
      quality: 2,
      date: date('1 MAY 1701'),
      text: 'Ann, daughter of Bo.',
      notes: ['Hard to read.'],
      raw: [{ tag: 'OBJE', pointer: 'M1', children: [] }],
    }
    const person = personRecord(1, {
      gedcomId: 'I1',
      names: [{ given: 'Ann', raw: [{ tag: 'ROMN', value: 'Ann', children: [] }] }],
      events: [
        {
          type: 'birth',
          citations: [{ sourceId: source.id }],
          raw: [{ tag: 'AGNC', value: 'Parish', children: [] }],
        },
      ],
      notes: ['A note.'],
      citations: [citation],
      raw: [{ tag: '_UID', value: '1234', children: [] }],
    })
    expect(record({ people: [person], sources: [source] }, 'I1').slice(1)).toEqual([
      '1 NAME Ann //',
      '2 GIVN Ann',
      '2 ROMN Ann',
      '1 SEX U',
      '1 BIRT Y',
      '2 SOUR @S1@',
      '2 AGNC Parish',
      '1 NOTE A note.',
      '1 SOUR @S1@',
      '2 PAGE Folio 3',
      '2 QUAY 2',
      '2 DATA',
      '3 DATE 1 MAY 1701',
      '3 TEXT Ann, daughter of Bo.',
      '2 NOTE Hard to read.',
      '2 OBJE @M1@',
      '1 _UID 1234',
    ])
  })

  it('drops a citation of a source that is not in the tree', () => {
    const person = personRecord(1, { gedcomId: 'I1', citations: [{ sourceId: uuid(299) }] })
    expect(record({ people: [person] }, 'I1')).toEqual(['0 @I1@ INDI', '1 SEX U'])
  })
})

// --- Families ---

describe('families', () => {
  const people = [1, 2, 3, 4].map((n) =>
    personRecord(n, { gedcomId: `I${n}`, sex: n === 1 ? 'male' : n === 2 ? 'female' : 'unknown' }),
  )

  it('writes links both ways, with children in order', () => {
    const family = familyRecord(1, {
      gedcomId: 'F1',
      partners: [uuid(1), uuid(2)],
      children: [{ personId: uuid(4) }, { personId: uuid(3) }],
    })
    const parts = { people, families: [family] }
    expect(record(parts, 'F1')).toEqual([
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '1 WIFE @I2@',
      '1 CHIL @I4@',
      '1 CHIL @I3@',
    ])
    expect(record(parts, 'I1')).toContain('1 FAMS @F1@')
    expect(record(parts, 'I2')).toContain('1 FAMS @F1@')
    expect(record(parts, 'I3')).toContain('1 FAMC @F1@')
    expect(record(parts, 'I4')).toContain('1 FAMC @F1@')
  })

  it.each([
    ['female then male', [2, 1], ['1 HUSB @I1@', '1 WIFE @I2@']],
    ['a woman, then someone of unknown sex', [2, 3], ['1 HUSB @I3@', '1 WIFE @I2@']],
    ['someone of unknown sex, then a man', [3, 1], ['1 HUSB @I1@', '1 WIFE @I3@']],
    ['two of unknown sex', [4, 3], ['1 HUSB @I4@', '1 WIFE @I3@']],
    ['a woman alone', [2], ['1 WIFE @I2@']],
    ['a man alone', [1], ['1 HUSB @I1@']],
    ['someone of unknown sex alone', [3], ['1 HUSB @I3@']],
  ])('puts partners in HUSB and WIFE: %s', (_, partners, expected) => {
    const family = familyRecord(1, { gedcomId: 'F1', partners: partners.map((n) => uuid(n)) })
    expect(record({ people, families: [family] }, 'F1').slice(1)).toEqual(expected)
  })

  it('writes a child relationship other than birth as _FREL and _MREL, in words Gramps reads', () => {
    const children = [5, 6, 7, 8, 9].map((n) => personRecord(n, { gedcomId: `I${n}` }))
    const family = familyRecord(1, {
      gedcomId: 'F1',
      partners: [uuid(1), uuid(2)],
      children: [
        { personId: uuid(5), relationships: { [uuid(1)]: 'adopted' } },
        { personId: uuid(6), relationships: { [uuid(1)]: 'foster', [uuid(2)]: 'foster' } },
        { personId: uuid(7), relationships: { [uuid(2)]: 'step' } },
        { personId: uuid(8), relationships: { [uuid(1)]: 'other', [uuid(2)]: 'unknown' } },
        { personId: uuid(9) },
      ],
    })
    const parts = { people: [...people, ...children], families: [family] }
    expect(record(parts, 'F1').slice(3)).toEqual([
      '1 CHIL @I5@',
      '2 _FREL Adopted',
      '2 _MREL Birth',
      '1 CHIL @I6@',
      '2 _FREL Foster',
      '2 _MREL Foster',
      '1 CHIL @I7@',
      '2 _FREL Birth',
      '2 _MREL Step',
      '1 CHIL @I8@',
      '2 _FREL Other',
      '2 _MREL Unknown',
      '1 CHIL @I9@',
    ])
  })

  it.each([
    ['adopted', 'adopted'],
    ['foster', 'foster'],
    ['step', 'step'],
    ['unknown', 'unknown'],
    ['other', 'other'],
  ] as const)(
    'adds PEDI %s when the child has that relationship to every partner',
    (relationship, pedigree) => {
      const child = personRecord(5, { gedcomId: 'I5' })
      const family = familyRecord(1, {
        gedcomId: 'F1',
        partners: [uuid(1), uuid(2)],
        children: [
          {
            personId: uuid(5),
            relationships: { [uuid(1)]: relationship, [uuid(2)]: relationship },
          },
        ],
      })
      expect(record({ people: [...people, child], families: [family] }, 'I5').slice(-2)).toEqual([
        '1 FAMC @F1@',
        `2 PEDI ${pedigree}`,
      ])
    },
  )

  it('adds no PEDI when the relationship differs between partners, or is birth', () => {
    const children = [5, 6].map((n) => personRecord(n, { gedcomId: `I${n}` }))
    const family = familyRecord(1, {
      gedcomId: 'F1',
      partners: [uuid(1), uuid(2)],
      children: [
        { personId: uuid(5), relationships: { [uuid(1)]: 'adopted' } },
        { personId: uuid(6) },
      ],
    })
    const parts = { people: [...people, ...children], families: [family] }
    expect(record(parts, 'I5').slice(-1)).toEqual(['1 FAMC @F1@'])
    expect(record(parts, 'I6').slice(-1)).toEqual(['1 FAMC @F1@'])
  })

  it('adds PEDI for the one partner of a family with one parent', () => {
    const child = personRecord(5, { gedcomId: 'I5' })
    const family = familyRecord(1, {
      gedcomId: 'F1',
      partners: [uuid(2)],
      children: [{ personId: uuid(5), relationships: { [uuid(2)]: 'adopted' } }],
    })
    const parts = { people: [...people, child], families: [family] }
    expect(record(parts, 'F1').slice(2)).toEqual(['1 CHIL @I5@', '2 _MREL Adopted'])
    expect(record(parts, 'I5').slice(-2)).toEqual(['1 FAMC @F1@', '2 PEDI adopted'])
  })

  it('writes family events, notes, citations and raw GEDCOM', () => {
    const source = sourceRecord(1, { gedcomId: 'S1' })
    const family = familyRecord(1, {
      gedcomId: 'F1',
      events: [
        { type: 'marriage', date: date('2 MAY 1748'), place: { name: 'Little Mossbury' } },
        { type: 'custom', label: 'Marriage banns' },
        { type: 'custom', label: 'Partnership', date: date('FROM 1788') },
        { type: 'divorce' },
      ],
      notes: ['First cousins.'],
      citations: [{ sourceId: source.id, page: 'Bond 117' }],
      raw: [{ tag: '_UID', value: '1234', children: [] }],
    })
    expect(record({ families: [family], sources: [source] }, 'F1').slice(1)).toEqual([
      '1 MARR',
      '2 DATE 2 MAY 1748',
      '2 PLAC Little Mossbury',
      '1 MARB Y',
      '1 EVEN',
      '2 TYPE Partnership',
      '2 DATE FROM 1788',
      '1 DIV Y',
      '1 NOTE First cousins.',
      '1 SOUR @S1@',
      '2 PAGE Bond 117',
      '1 _UID 1234',
    ])
  })
})

// --- Sources and other records ---

describe('sources', () => {
  it('writes a source, pointing to its repository record', () => {
    const source = sourceRecord(1, {
      gedcomId: 'S1',
      title: 'Parish registers',
      author: 'The parish clerk',
      publication: 'Manuscript registers',
      abbreviation: 'Registers',
      text: 'Baptisms are in Latin.\nBurials are in a separate book.',
      repository: { gedcomId: 'R1', name: 'Record Office', callNumber: 'MR/1/4' },
      notes: ['Rebound in 1850.'],
      raw: [{ tag: '_UID', value: '1234', children: [] }],
    })
    const parts = {
      sources: [source],
      otherRecords: [
        {
          tag: 'REPO',
          xref: 'R1',
          children: [{ tag: 'NAME', value: 'Record Office', children: [] }],
        },
      ],
    }
    expect(record(parts, 'S1')).toEqual([
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '1 AUTH The parish clerk',
      '1 PUBL Manuscript registers',
      '1 ABBR Registers',
      '1 TEXT Baptisms are in Latin.',
      '2 CONT Burials are in a separate book.',
      '1 REPO @R1@',
      '2 CALN MR/1/4',
      '1 NOTE Rebound in 1850.',
      '1 _UID 1234',
    ])
    expect(record(parts, 'R1')).toEqual(['0 @R1@ REPO', '1 NAME Record Office'])
  })

  it('writes one repository record for each repository name that has no record', () => {
    const parts = {
      sources: [
        sourceRecord(1, { gedcomId: 'S1', repository: { name: 'Record Office' } }),
        sourceRecord(2, { gedcomId: 'S2', repository: { name: 'Archive', callNumber: 'A/1' } }),
        sourceRecord(3, { gedcomId: 'S3', repository: { gedcomId: 'R9', name: 'Record Office' } }),
      ],
    }
    expect(record(parts, 'S1').slice(-1)).toEqual(['1 REPO @R1@'])
    expect(record(parts, 'S2').slice(-2)).toEqual(['1 REPO @R2@', '2 CALN A/1'])
    expect(record(parts, 'S3').slice(-1)).toEqual(['1 REPO @R1@'])
    expect(record(parts, 'R1')).toEqual(['0 @R1@ REPO', '1 NAME Record Office'])
    expect(record(parts, 'R2')).toEqual(['0 @R2@ REPO', '1 NAME Archive'])
  })
})

describe('other records', () => {
  it('writes records kept from the import back as they were', () => {
    const parts = {
      otherRecords: [
        {
          tag: 'OBJE',
          xref: 'M1',
          children: [
            {
              tag: 'FILE',
              value: 'portrait.jpg',
              children: [{ tag: 'FORM', value: 'jpg', children: [] }],
            },
          ],
        },
        { tag: '_PLAC', xref: 'X1', value: 'Mossbury', children: [] },
      ],
    }
    expect(record(parts, 'M1')).toEqual(['0 @M1@ OBJE', '1 FILE portrait.jpg', '2 FORM jpg'])
    expect(record(parts, 'X1')).toEqual(['0 @X1@ _PLAC Mossbury'])
  })
})

// --- Photos and documents (#244, ADR 0015) ---

describe('photos and documents', () => {
  const file = (n: number, ending = 'jpg') => `media/${uuid(400 + n)}.${ending}`

  it('writes a record for each, with its file name, title, date, place, notes and ID', () => {
    const media = [
      photoRecord(1, {
        title: 'Outside the mill',
        date: date('ABT 1890'),
        place: { name: 'Little Fenwick', latitude: 50.5, longitude: -1.25 },
        notes: ['By the wheel.\nTaken in spring.', 'From an album.'],
      }),
    ]
    expect(recordWithUid({ media }, 'M1')).toEqual([
      '0 @M1@ OBJE',
      `1 FILE ${file(1)}`,
      '2 FORM jpg',
      '2 TITL Outside the mill',
      '1 _DATE ABT 1890',
      '1 _PLAC Little Fenwick',
      '2 MAP',
      '3 LATI N50.5',
      '3 LONG W1.25',
      '1 NOTE By the wheel.',
      '2 CONT Taken in spring.',
      '1 NOTE From an album.',
      '1 _UID 00000000000040008000000000000301',
    ])
  })

  it.each([
    ['jpeg', 'jpg'],
    ['png', 'png'],
    ['webp', 'webp'],
    ['pdf', 'pdf'],
  ] as const)(
    'writes only what it knows of a %s, ending its file name in .%s',
    (format, ending) => {
      const media = [photoRecord(1, { format })]
      expect(record({ media }, 'M1')).toEqual([
        '0 @M1@ OBJE',
        `1 FILE ${file(1, ending)}`,
        `2 FORM ${ending}`,
      ])
    },
  )

  it('links them from their people, families and sources, in the order they show', () => {
    const parts = {
      people: [personRecord(1, { media: [uuid(302), uuid(301)], notes: ['A note'] })],
      families: [familyRecord(1, { partners: [uuid(1)], media: [uuid(301)] })],
      sources: [sourceRecord(1, { media: [uuid(302)] })],
      media: [photoRecord(1), photoRecord(2)],
    }
    expect(record(parts, 'I1')).toEqual([
      '0 @I1@ INDI',
      '1 SEX U',
      '1 FAMS @F1@',
      '1 NOTE A note',
      '1 OBJE @M2@',
      '1 OBJE @M1@',
    ])
    expect(record(parts, 'F1')).toEqual(['0 @F1@ FAM', '1 HUSB @I1@', '1 OBJE @M1@'])
    expect(record(parts, 'S1')).toEqual(['0 @S1@ SOUR', '1 TITL Source 1', '1 OBJE @M2@'])
  })

  const mainPhoto = (mediaId: string) => ({ fileId: uuid(450), size: 9, mediaId })
  const links = (person: Partial<Person>, media = [photoRecord(1), photoRecord(2)]) =>
    record({ people: [personRecord(1, person)], media }, 'I1').slice(2)

  it("puts the photo a person's main photo came from first, and marks it", () => {
    expect(links({ media: [uuid(301), uuid(302)], mainPhoto: mainPhoto(uuid(302)) })).toEqual([
      '1 OBJE @M2@',
      '2 _PRIM Y',
      '1 OBJE @M1@',
    ])
  })

  it('marks none when the main photo came from one deleted since, or taken off them', () => {
    const both = [uuid(301), uuid(302)]
    expect(links({ media: both, mainPhoto: mainPhoto(uuid(303)) })).toEqual([
      '1 OBJE @M1@',
      '1 OBJE @M2@',
    ])
    expect(links({ media: [uuid(301)], mainPhoto: mainPhoto(uuid(302)) })).toEqual(['1 OBJE @M1@'])
  })

  it('leaves out a link to one that is not in the tree', () => {
    expect(links({ media: [uuid(309), uuid(301)] })).toEqual(['1 OBJE @M1@'])
  })

  it("keeps another program's media and links as they were, and gives ours other IDs", () => {
    const parts = {
      people: [
        personRecord(1, {
          media: [uuid(301)],
          mainPhoto: mainPhoto(uuid(301)),
          raw: [
            {
              tag: 'OBJE',
              pointer: 'M1',
              children: [{ tag: '_PRIM', value: 'Y', children: [] }],
            },
          ],
        }),
      ],
      media: [photoRecord(1)],
      otherRecords: [
        {
          tag: 'OBJE',
          xref: 'M1',
          children: [{ tag: 'FILE', value: 'portrait.jpg', children: [] }],
        },
      ],
    }
    expect(record(parts, 'I1').slice(2)).toEqual([
      '1 OBJE @M2@',
      '2 _PRIM Y',
      '1 OBJE @M1@',
      '2 _PRIM Y',
    ])
    expect(record(parts, 'M1')).toEqual(['0 @M1@ OBJE', '1 FILE portrait.jpg'])
    expect(record(parts, 'M2')[1]).toBe(`1 FILE ${file(1)}`)
  })

  it("never lets another program's link to a missing record lead to one of ours", () => {
    const people = [personRecord(1, { raw: [{ tag: 'OBJE', pointer: 'M1', children: [] }] })]
    const written = lines({ people, media: [photoRecord(1)] })
    expect(written).toContain('1 OBJE @M1@')
    expect(written).toContain('0 @M2@ OBJE')
    expect(written).not.toContain('0 @M1@ OBJE')
  })
})

// --- Round trips ---

describe('round trips', () => {
  it('gives back the GEDCOM 5.5.1 sample family, with the same record IDs (#194)', () => {
    const first = fixture('sample-family-5.5.1.ged')
    const second = reimported(first)
    expect(comparable(second)).toEqual(comparable(first))
    for (const kind of ['people', 'families', 'sources'] as const) {
      expect(second[kind].map((record) => record.id)).toEqual(
        first[kind].map((record) => record.id),
      )
    }
    expect(second.people.map((person) => person.gedcomId)).toEqual(
      first.people.map((person) => person.gedcomId),
    )
    expect(second.warnings).toEqual([])
    expect(second.report.problems).toEqual([])
  })

  it('gives back the GEDCOM 7.0 sample family written as 5.5.1, with a submitter added', () => {
    const first = fixture('sample-family-7.0.ged')
    const second = reimported(first)
    expect(second.otherRecords.at(-1)).toEqual({
      tag: 'SUBM',
      xref: 'U1',
      children: [{ tag: 'NAME', value: 'Unknown', children: [] }],
    })
    expect(comparable({ ...second, otherRecords: second.otherRecords.slice(0, -1) })).toEqual(
      comparable(first),
    )
    expect(second.people.map((person) => person.id)).toEqual(
      first.people.map((person) => person.id),
    )
    expect(second.warnings).toEqual([])
    expect(second.report.problems).toEqual([])
  })

  /** The sample family, whose files have media links of their own, with photos added to it. */
  function withPhotos() {
    const first = fixture('sample-family-5.5.1.ged')
    const own = [
      photoRecord(1, { title: 'Outside the mill', date: date('1890'), notes: ['By the wheel.'] }),
      photoRecord(2, { format: 'pdf', title: 'A letter' }),
    ]
    const media = own.map(({ id }) => id)
    const add = <T extends object>(records: T[]) =>
      records.map((each, index) => (index < 3 ? { ...each, media } : each))
    const people = add(first.people).map((each, index) =>
      index === 0
        ? { ...each, mainPhoto: { fileId: uuid(450), size: 9, mediaId: uuid(301) } }
        : each,
    )
    const families = add(first.families)
    const sources = add(first.sources)
    const exported = { people, families, sources, otherRecords: first.otherRecords, media: own }
    return { first, exported, ids: new Set(media) }
  }

  it("gives back a tree without its own photos, which it has, and with other programs' (#244)", () => {
    const { first, exported, ids } = withPhotos()
    expect(text(exported)).toContain('2 TITL Outside the mill')
    const second = reimported(exported, ids)
    expect(comparable(second)).toEqual(comparable(first))
    expect(second.warnings).toEqual([])
    expect(second.report).toEqual(reimported(first).report)
  })

  it('keeps the photos raw in another tree, and writes them and their links back (#244)', () => {
    const { first, exported } = withPhotos()
    const second = reimported(exported)
    const count = (from: ImportedTree) =>
      from.otherRecords.filter((record) => record.tag === 'OBJE').length
    expect(count(second)).toBe(count(first) + 2)
    expect(second.people[0]?.raw?.filter((raw) => raw.tag === 'OBJE')).toEqual([
      {
        tag: 'OBJE',
        pointer: expect.any(String) as string,
        children: [{ tag: '_PRIM', value: 'Y', children: [] }],
      },
      { tag: 'OBJE', pointer: expect.any(String) as string, children: [] },
    ])
    expect(second.report.problems).toEqual([])
    expect(comparable(reimported(second))).toEqual(comparable(second))
  })

  it('never writes a line longer than 255 bytes', () => {
    for (const name of ['sample-family-5.5.1.ged', 'sample-family-7.0.ged']) {
      const written = new TextDecoder().decode(writeGedcom(fixture(name)))
      for (const line of written.split('\n')) expect(bytes(line), line).toBeLessThanOrEqual(255)
    }
  })
})
