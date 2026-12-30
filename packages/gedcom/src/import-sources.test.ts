import { citationSchema, LONG_TEXT, SHORT_TEXT, sourceSchema } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { family, fileFrom, fixture, imported, person, source, uuid } from './test-helpers.ts'
import { importGedcom } from './import.ts'

// Sources, citations, notes and other records (#41). In 5.5.1 files the first body line is
// line 5; in 7.0 files it is line 4.

// --- Sources ---

describe('sources', () => {
  it('reads a source record, copying in the name of its repository', () => {
    const result = imported([
      '0 @S1@ SOUR',
      '1 TITL Parish registers of Mossbury',
      '1 AUTH The parish clerk',
      '1 PUBL Manuscript registers, 1690 to 1812',
      '1 ABBR Mossbury registers',
      '1 TEXT Baptisms are in Latin until 1733.',
      '2 CONT Burials are in a separate book.',
      '1 REPO @R1@',
      '2 CALN MR/1/4',
      '1 NOTE Rebound in 1850.',
      // Another program's ID, which isn't a UUID, is kept raw (#194).
      '1 _UID 0A9B8C7D6E5F40312A3B4C5D6E7F8091',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
      '0 @R1@ REPO',
      '1 NAME Quarrel County Record Office',
      '1 ADDR Shire Hall',
    ])
    expect(result.sources).toEqual([
      {
        id: uuid(1),
        gedcomId: 'S1',
        title: 'Parish registers of Mossbury',
        author: 'The parish clerk',
        publication: 'Manuscript registers, 1690 to 1812',
        abbreviation: 'Mossbury registers',
        text: 'Baptisms are in Latin until 1733.\nBurials are in a separate book.',
        repository: { gedcomId: 'R1', name: 'Quarrel County Record Office', callNumber: 'MR/1/4' },
        notes: ['Rebound in 1850.'],
        raw: [{ tag: '_UID', value: '0A9B8C7D6E5F40312A3B4C5D6E7F8091', children: [] }],
        version: 1,
      },
    ])
    expect(sourceSchema.safeParse(result.sources[0]).success).toBe(true)
    expect(result.report.droppedChangeStamps).toBe(1)
    expect(result.warnings).toEqual([])
  })

  it('keeps the repository record itself raw, once, however many sources use it', () => {
    const result = imported([
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '1 REPO @R1@',
      '2 CALN MR/1/4',
      '0 @S2@ SOUR',
      '1 TITL Marriage bonds',
      '1 REPO @R1@',
      '0 @R1@ REPO',
      '1 NAME Record Office',
      '1 ADDR Shire Hall',
    ])
    expect(source(result, 'S1').repository).toEqual({
      gedcomId: 'R1',
      name: 'Record Office',
      callNumber: 'MR/1/4',
    })
    expect(source(result, 'S2').repository).toEqual({ gedcomId: 'R1', name: 'Record Office' })
    expect(result.otherRecords).toEqual([
      {
        tag: 'REPO',
        xref: 'R1',
        children: [
          { tag: 'NAME', value: 'Record Office', children: [] },
          { tag: 'ADDR', value: 'Shire Hall', children: [] },
        ],
      },
    ])
  })

  it('keeps a second repository, one with no name and one written in place raw on the source', () => {
    const result = imported([
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '1 REPO @R1@',
      '1 REPO @R2@',
      '0 @S2@ SOUR',
      '1 TITL Marriage bonds',
      '1 REPO @R3@',
      '0 @S3@ SOUR',
      '1 TITL Wills',
      '1 REPO',
      '2 CALN W/12',
      '0 @R1@ REPO',
      '1 NAME Record Office',
      '0 @R2@ REPO',
      '1 NAME Diocesan Archive',
      '0 @R3@ REPO',
      '1 ADDR Shire Hall',
    ])
    expect(source(result, 'S1').repository).toEqual({ gedcomId: 'R1', name: 'Record Office' })
    expect(source(result, 'S1').raw).toEqual([{ tag: 'REPO', pointer: 'R2', children: [] }])
    expect(source(result, 'S2').repository).toBeUndefined()
    expect(source(result, 'S2').raw).toEqual([{ tag: 'REPO', pointer: 'R3', children: [] }])
    expect(source(result, 'S3').repository).toBeUndefined()
    expect(source(result, 'S3').raw).toEqual([
      { tag: 'REPO', children: [{ tag: 'CALN', value: 'W/12', children: [] }] },
    ])
    expect(result.warnings).toEqual([])
  })

  it('uses the abbreviation as the title when there is none, then "Untitled source", with a warning', () => {
    const result = imported([
      '0 @S1@ SOUR',
      '1 ABBR Mossbury registers',
      '0 @S2@ SOUR',
      '1 AUTH The parish clerk',
    ])
    expect(source(result, 'S1')).toMatchObject({
      title: 'Mossbury registers',
      abbreviation: 'Mossbury registers',
    })
    expect(source(result, 'S2').title).toBe('Untitled source')
    expect(result.warnings).toEqual([
      { code: 'untitled-source', tag: 'SOUR', gedcomId: 'S2', lineNumber: 7 },
    ])
  })

  it('gives sources IDs in file order with people and families', () => {
    const result = imported(['0 @I1@ INDI', '0 @S1@ SOUR', '1 TITL Registers', '0 @F1@ FAM'])
    expect(person(result, 'I1').id).toBe(uuid(1))
    expect(source(result, 'S1').id).toBe(uuid(2))
    expect(family(result, 'F1').id).toBe(uuid(3))
  })
})

// --- Citations ---

describe('citations', () => {
  it('reads a citation with its page, quality, date, text and notes', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 BIRT',
      '2 SOUR @S1@',
      '3 PAGE Baptisms 1701, folio 3',
      '3 QUAY 2',
      '3 DATA',
      '4 DATE 1 MAY 1701',
      '4 TEXT Josiah, son of Ezra.',
      '3 NOTE Hard to read.',
      '3 OBJE @M1@',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '0 @M1@ OBJE',
      '1 FILE folio-3.jpg',
    ])
    const citation = person(result, 'I1').events?.[0]?.citations?.[0]
    expect(citation).toEqual({
      sourceId: source(result, 'S1').id,
      page: 'Baptisms 1701, folio 3',
      quality: 2,
      date: expect.objectContaining({ kind: 'date', original: '1 MAY 1701' }) as unknown,
      text: 'Josiah, son of Ezra.',
      notes: ['Hard to read.'],
      raw: [{ tag: 'OBJE', pointer: 'M1', children: [] }],
    })
    expect(citationSchema.safeParse(citation).success).toBe(true)
  })

  it('reads citations on people, names, events, attributes and families', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NAME Josiah /Ottermere/',
      '2 SOUR @S1@',
      '1 BIRT',
      '2 SOUR @S1@',
      '1 OCCU Miller',
      '2 SOUR @S1@',
      '1 SOUR @S1@',
      '0 @F1@ FAM',
      '1 MARR',
      '2 SOUR @S1@',
      '1 SOUR @S1@',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
    ])
    const cited = [{ sourceId: source(result, 'S1').id }]
    const josiah = person(result, 'I1')
    expect(josiah.names[0]?.citations).toEqual(cited)
    expect(josiah.events?.[0]?.citations).toEqual(cited)
    expect(josiah.attributes?.[0]?.citations).toEqual(cited)
    expect(josiah.citations).toEqual(cited)
    expect(family(result, 'F1').events?.[0]?.citations).toEqual(cited)
    expect(family(result, 'F1').citations).toEqual(cited)
    expect(result.report.counts.citations).toBe(6)
  })

  it('reads quality 0 to 3, and leaves out any other, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 SOUR @S1@',
      '2 QUAY 0',
      '1 SOUR @S1@',
      '2 QUAY 3',
      '1 SOUR @S1@',
      '2 QUAY 5',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
    ])
    expect(person(result, 'I1').citations?.map((citation) => citation.quality)).toEqual([
      0,
      3,
      undefined,
    ])
    expect(result.warnings).toEqual([
      { code: 'unrecognised-value', tag: 'QUAY', gedcomId: 'I1', lineNumber: 11 },
    ])
  })

  it('joins several transcriptions into the citation text', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 SOUR @S1@',
      '2 DATA',
      '3 TEXT Josiah, son of Ezra.',
      '3 TEXT Baptised privately.',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
    ])
    expect(person(result, 'I1').citations?.[0]?.text).toBe(
      'Josiah, son of Ezra.\nBaptised privately.',
    )
  })

  it('turns a citation with text instead of a source into a new source, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 BIRT',
      '2 SOUR Family Bible of Abel Quillfeather, page of births',
      '3 TEXT Gideon, born the second of January.',
      '3 QUAY 1',
      '3 NOTE Copied out by his sister.',
    ])
    expect(result.sources).toEqual([
      {
        id: uuid(2),
        title: 'Family Bible of Abel Quillfeather, page of births',
        version: 1,
      },
    ])
    expect(person(result, 'I1').events?.[0]?.citations).toEqual([
      {
        sourceId: uuid(2),
        quality: 1,
        text: 'Gideon, born the second of January.',
        notes: ['Copied out by his sister.'],
      },
    ])
    expect(result.warnings).toEqual([
      { code: 'text-only-citation', tag: 'SOUR', gedcomId: 'I1', lineNumber: 7 },
    ])
  })

  it('keeps the whole of a long or multi-line text citation as the new source text', () => {
    const long = 'x'.repeat(SHORT_TEXT + 10)
    const result = imported([
      '0 @I1@ INDI',
      '1 SOUR Family Bible',
      '2 CONT Births page, in two hands.',
      `1 SOUR ${long}`,
    ])
    expect(result.sources.map(({ title, text }) => ({ title, text }))).toEqual([
      { title: 'Family Bible', text: 'Family Bible\nBirths page, in two hands.' },
      { title: 'x'.repeat(SHORT_TEXT), text: long },
    ])
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      'text-only-citation',
      'text-only-citation',
    ])
  })

  it('drops a citation of a missing source, or of a record that is not a source, with a warning', () => {
    const result = imported(['0 @I1@ INDI', '1 SOUR @S9@', '2 PAGE Folio 3', '1 SOUR @I1@'])
    expect(person(result, 'I1').citations).toBeUndefined()
    expect(result.warnings).toEqual([
      { code: 'dropped-link', tag: 'SOUR', gedcomId: 'I1', lineNumber: 6 },
      { code: 'dropped-link', tag: 'SOUR', gedcomId: 'I1', lineNumber: 8 },
    ])
  })

  it("keeps GEDCOM 7's citation of @VOID@ raw", () => {
    const result = imported(['0 @I1@ INDI', '1 SOUR @VOID@', '2 PAGE Folio 3'], '7.0')
    expect(person(result, 'I1').citations).toBeUndefined()
    expect(person(result, 'I1').raw).toEqual([
      {
        tag: 'SOUR',
        pointer: 'VOID',
        children: [{ tag: 'PAGE', value: 'Folio 3', children: [] }],
      },
    ])
    expect(result.warnings).toEqual([])
  })
})

// --- Notes ---

describe('notes', () => {
  it('reads notes written in place, joining continuation lines and skipping empty ones', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NOTE Ran the mill at Moss',
      '2 CONC bury.',
      '2 CONT Rebuilt the wheel.',
      '1 NOTE',
      '1 NOTE Second note.',
    ])
    expect(person(result, 'I1').notes).toEqual([
      'Ran the mill at Mossbury.\nRebuilt the wheel.',
      'Second note.',
    ])
  })

  it('copies a shared note into each place that uses it', () => {
    const shared = 'The households shared the lease\non Mossbury Mill.'
    const result = imported([
      '0 @I1@ INDI',
      '1 NOTE @N1@',
      '1 BIRT',
      '2 NOTE @N1@',
      '0 @F1@ FAM',
      '1 NOTE @N1@',
      '0 @N1@ NOTE The households shared the lease',
      '1 CONT on Mossbury Mill.',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
    ])
    expect(person(result, 'I1').notes).toEqual([shared])
    expect(person(result, 'I1').events?.[0]?.notes).toEqual([shared])
    expect(family(result, 'F1').notes).toEqual([shared])
    expect(result.otherRecords).toEqual([])
    expect(result.report).toMatchObject({
      counts: { notes: 3 },
      unusedSharedNotes: 0,
      droppedChangeStamps: 1,
    })
  })

  it("reads GEDCOM 7's SNOTE links and records alongside notes written in place", () => {
    const result = imported(
      ['0 @I1@ INDI', '1 SNOTE @N1@', '1 NOTE Written in place.', '0 @N1@ SNOTE Shared text.'],
      '7.0',
    )
    expect(person(result, 'I1').notes).toEqual(['Shared text.', 'Written in place.'])
  })

  it('reads notes on names, citations and sources', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NAME Josiah /Ottermere/',
      '2 NOTE Spelled Otermere in some records.',
      '1 SOUR @S1@',
      '2 NOTE Hard to read.',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '1 NOTE Rebound in 1850.',
    ])
    expect(person(result, 'I1').names[0]?.notes).toEqual(['Spelled Otermere in some records.'])
    expect(person(result, 'I1').citations?.[0]?.notes).toEqual(['Hard to read.'])
    expect(source(result, 'S1').notes).toEqual(['Rebound in 1850.'])
  })

  it('keeps a shared note raw when nothing uses it or a raw structure points to it', () => {
    const result = imported([
      '0 @I1@ INDI',
      '0 @N1@ NOTE Used by nothing.',
      '0 @N2@ NOTE Used by a structure kept raw.',
      '0 @I2@ INDI',
      '1 ASSO @I1@',
      '2 NOTE @N2@',
    ])
    expect(result.otherRecords).toEqual([
      { tag: 'NOTE', xref: 'N1', value: 'Used by nothing.', children: [] },
      { tag: 'NOTE', xref: 'N2', value: 'Used by a structure kept raw.', children: [] },
    ])
    expect(result.report.unusedSharedNotes).toBe(1)
  })

  it('drops what a note holds besides its text, with a warning', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NOTE @N1@',
      '1 NOTE Written in place.',
      '2 SOUR @S1@',
      '0 @N1@ NOTE Shared text.',
      '1 REFN 12',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
    ])
    expect(person(result, 'I1').notes).toEqual(['Shared text.', 'Written in place.'])
    expect(result.warnings).toEqual([
      { code: 'dropped-structure', tag: 'SOUR', gedcomId: 'I1', lineNumber: 8 },
      { code: 'dropped-structure', tag: 'REFN', gedcomId: 'N1', lineNumber: 10 },
    ])
  })

  it('drops a link to a missing note, with a warning', () => {
    const result = imported(['0 @I1@ INDI', '1 NOTE @N9@'])
    expect(person(result, 'I1').notes).toBeUndefined()
    expect(result.warnings).toEqual([
      { code: 'dropped-link', tag: 'NOTE', gedcomId: 'I1', lineNumber: 6 },
    ])
  })

  it('shortens an over-long note, with a warning', () => {
    const result = imported(['0 @I1@ INDI', `1 NOTE ${'x'.repeat(LONG_TEXT + 1)}`])
    expect(person(result, 'I1').notes?.[0]).toHaveLength(LONG_TEXT)
    expect(result.warnings).toEqual([
      { code: 'text-shortened', tag: 'NOTE', gedcomId: 'I1', lineNumber: 6 },
    ])
  })
})

// --- Everything else ---

describe('other records', () => {
  it('keeps media, submitter, repository and extension records raw, without change stamps', () => {
    const result = imported([
      '0 @M1@ OBJE',
      '1 FILE portrait.jpg',
      '2 FORM jpg',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
      '0 @U1@ SUBM',
      '1 NAME Fixture Author',
      '0 @R1@ REPO',
      '1 NAME Record Office',
      '0 @X1@ _PLAC',
      '1 NAME Mossbury',
    ])
    expect(result.otherRecords).toEqual([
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
      {
        tag: 'SUBM',
        xref: 'U1',
        children: [{ tag: 'NAME', value: 'Fixture Author', children: [] }],
      },
      {
        tag: 'REPO',
        xref: 'R1',
        children: [{ tag: 'NAME', value: 'Record Office', children: [] }],
      },
      { tag: '_PLAC', xref: 'X1', children: [{ tag: 'NAME', value: 'Mossbury', children: [] }] },
    ])
    expect(result.report.droppedChangeStamps).toBe(1)
  })
})

describe('restrictions', () => {
  it('counts records with a restriction anywhere in them, and keeps it raw', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 RESN privacy',
      '0 @I2@ INDI',
      '1 BIRT',
      '2 RESN confidential',
      '0 @F1@ FAM',
      '1 RESN locked',
      '0 @I3@ INDI',
    ])
    expect(result.report.restrictedRecords).toBe(3)
    expect(person(result, 'I1').raw).toEqual([{ tag: 'RESN', value: 'privacy', children: [] }])
    expect(person(result, 'I2').events?.[0]?.raw).toEqual([
      { tag: 'RESN', value: 'confidential', children: [] },
    ])
  })
})

describe('links to missing records', () => {
  it("reports each once: as the importer's warning, or as the reader's problem when kept raw", () => {
    const file = fileFrom(['0 @I1@ INDI', '1 SOUR @S9@', '1 ASSO @I9@'])
    expect(file.problems.map((problem) => problem.lineNumber)).toEqual([6, 7])

    const result = importGedcom(file, { newId: () => uuid(1) })
    expect(result.warnings).toEqual([
      { code: 'dropped-link', tag: 'SOUR', gedcomId: 'I1', lineNumber: 6 },
    ])
    expect(result.report.problems).toEqual([
      { code: 'unresolved-pointer', count: 1, lineNumbers: [7] },
    ])
    expect(person(result, 'I1').raw).toEqual([{ tag: 'ASSO', pointer: 'I9', children: [] }])
  })
})

// --- The sample families ---

describe('the GEDCOM 5.5.1 sample family', () => {
  const result = fixture('sample-family-5.5.1.ged')

  it('imports the sources, with their repository, and all of them are valid', () => {
    expect(result.sources.map((record) => record.title)).toEqual([
      'Parish registers of Little Mossbury',
      'Quarrel County marriage bonds',
      'Family Bible of Abel Quillfeather, page of births',
    ])
    expect(source(result, 'S1').repository).toEqual({
      gedcomId: 'R1',
      name: 'Quarrel County Record Office',
      callNumber: 'MR/1/4',
    })
    expect(source(result, 'S2').text).toBe(
      'Bonds are filed by year, then by number. Bonds before 1750 are faded\n' +
        'and some names are hard to read.',
    )
    for (const record of result.sources)
      expect(sourceSchema.safeParse(record).success, record.title).toBe(true)
  })

  it('imports the citations', () => {
    expect(family(result, 'F3').events?.[0]?.citations).toEqual([
      {
        sourceId: source(result, 'S2').id,
        page: 'Bond 117',
        quality: 3,
        date: expect.objectContaining({ original: '1 MAY 1748' }) as unknown,
        text: 'Nathaniel Quillfeather, miller, and Charity Bramblewick, of this parish.',
      },
    ])
    expect(person(result, 'I28').events?.[0]?.citations).toEqual([
      { sourceId: result.sources[2]?.id },
    ])
  })

  it('imports the notes, shared and written in place', () => {
    const shared =
      'The Ottermere and Bramblewick households shared the lease on Mossbury Mill\n' +
      'before either family owned it.'
    expect(person(result, 'I2').notes).toEqual([shared])
    expect(person(result, 'I3').notes).toEqual([shared])
    expect(person(result, 'I5').notes).toEqual([
      'Nathaniel ran the mill at Mossbury for thirty-five years and rebuilt the wheel after ' +
        'the flood of 1771.\nHe kept the mill accounts himself, in a hand nobody else could read.',
    ])
    expect(family(result, 'F6').notes).toEqual(['Silas and Temperance were first cousins.'])
  })

  it('keeps the submitter and repository records raw', () => {
    expect(result.otherRecords.map((record) => [record.tag, record.xref])).toEqual([
      ['SUBM', 'U1'],
      ['REPO', 'R1'],
    ])
  })
})

describe('the GEDCOM 7.0 sample family', () => {
  const result = fixture('sample-family-7.0.ged')

  it('imports the source, the citation and the notes', () => {
    expect(result.sources).toEqual([
      {
        id: source(result, 'S1').id,
        gedcomId: 'S1',
        title: 'Brindle civil registers',
        repository: { gedcomId: 'R1', name: 'Brindle Town Archive', callNumber: 'BR-12' },
        version: 1,
      },
    ])
    expect(person(result, 'I5').events?.[1]?.citations).toEqual([
      { sourceId: source(result, 'S1').id, page: 'Adoption entry 9' },
    ])
    expect(person(result, 'I1').notes).toEqual([
      'Augustin kept bees.\nHis notebooks on them run to eleven volumes.',
    ])
    const ledger = ['The Quist family kept a household ledger from 1870 to 1930.']
    expect(person(result, 'I6').notes).toEqual(ledger)
    expect(person(result, 'I8').notes).toEqual(ledger)
  })
})
