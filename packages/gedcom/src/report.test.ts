import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readGedcom } from './read.ts'
import { formatGedcomReport, summariseGedcom, type GedcomSummary } from './report.ts'

const encoder = new TextEncoder()

function summarise(lines: string[]): GedcomSummary {
  return summariseGedcom(readGedcom(encoder.encode(lines.join('\n') + '\n')))
}

const HEAD = [
  '0 HEAD',
  '1 SOUR FAMILY_PROGRAM',
  '2 NAME Family Program',
  '2 VERS 9.2',
  '1 GEDC',
  '2 VERS 5.5.1',
  '1 CHAR UTF-8',
]

function fixture(name: string): GedcomSummary {
  const bytes = readFileSync(new URL(`../../../fixtures/synthetic/${name}`, import.meta.url))
  return summariseGedcom(readGedcom(new Uint8Array(bytes)))
}

describe('summariseGedcom', () => {
  it('gives the version, encoding and exporting program', () => {
    expect(summarise([...HEAD, '0 TRLR'])).toMatchObject({
      readable: true,
      version: '5.5.1',
      encoding: 'UTF-8',
      program: { id: 'FAMILY_PROGRAM', name: 'Family Program', version: '9.2' },
    })
  })

  it('leaves the program out when HEAD does not name one', () => {
    const summary = summarise(['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', '0 TRLR'])
    expect(summary).toMatchObject({ readable: true })
    expect(summary).not.toHaveProperty('program')
  })

  it('counts records by type, and every tag at every level outside HEAD', () => {
    const summary = summarise([
      ...HEAD,
      '0 @I1@ INDI',
      '1 NAME Ann /Lee/',
      '1 BIRT',
      '2 DATE 1900',
      '0 @I2@ INDI',
      '1 NAME Bo /Lee/',
      '0 @F1@ FAM',
      '1 HUSB @I2@',
      '0 TRLR',
    ])
    expect(summary).toMatchObject({
      records: { INDI: 2, FAM: 1 },
      tags: { INDI: 2, NAME: 2, BIRT: 1, DATE: 1, FAM: 1, HUSB: 1 },
    })
  })

  it('lists extension tags with where they appear, most common first, then by path', () => {
    const summary = summarise([
      ...HEAD,
      '0 @I1@ INDI',
      '1 _UID 1',
      '1 BIRT',
      '2 _FOUND yes',
      '3 _NOTE more',
      '0 @I2@ INDI',
      '1 _UID 2',
      '0 @F1@ FAM',
      '1 CHIL @I1@',
      '2 _FREL Adopted',
      '0 _PLAC Esterland',
      '0 TRLR',
    ])
    expect(summary).toMatchObject({
      extensionTags: [
        { path: 'INDI._UID', count: 2 },
        { path: 'FAM.CHIL._FREL', count: 1 },
        { path: 'INDI.BIRT._FOUND', count: 1 },
        { path: 'INDI.BIRT._FOUND._NOTE', count: 1 },
        { path: '_PLAC', count: 1 },
      ],
    })
  })

  it('groups problems by code, most common first, with the first five line numbers of each', () => {
    const summary = summarise([
      '0 HEAD',
      '1 GEDC',
      '2 VERS 5.5.1',
      '1 CHAR UTF-8',
      '0 @F1@ FAM',
      ...['I1', 'I2', 'I3', 'I4', 'I5', 'I6'].map((id) => `1 CHIL @${id}@`),
      '1 NA.ME broken',
    ])
    expect(summary).toMatchObject({
      problems: [
        { code: 'unresolved-pointer', count: 6, lineNumbers: [6, 7, 8, 9, 10] },
        { code: 'invalid-line', count: 1, lineNumbers: [12] },
        { code: 'missing-trailer', count: 1, lineNumbers: [] },
      ],
    })
  })

  it('reports a file it cannot read, with the reason', () => {
    expect(summariseGedcom(readGedcom(new Uint8Array()))).toEqual({
      readable: false,
      error: 'empty-file',
    })
  })

  it('summarises the GEDCOM 5.5.1 sample family', () => {
    expect(fixture('sample-family-5.5.1.ged')).toMatchObject({
      readable: true,
      version: '5.5.1',
      encoding: 'UTF-8',
      program: { id: 'DENDROGENY', name: 'Dendrogeny synthetic fixtures', version: '1' },
      records: { INDI: 40, FAM: 15, SOUR: 2, NOTE: 1, REPO: 1, SUBM: 1 },
      extensionTags: [
        { path: 'FAM.CHIL._FREL', count: 6 },
        { path: 'FAM.CHIL._MREL', count: 6 },
        { path: 'INDI._UID', count: 3 },
      ],
      problems: [],
    })
  })

  it('summarises the GEDCOM 7.0 sample family', () => {
    expect(fixture('sample-family-7.0.ged')).toMatchObject({
      readable: true,
      version: '7.0',
      records: { INDI: 10, FAM: 5, SNOTE: 1, SOUR: 1, REPO: 1 },
      extensionTags: [{ path: 'INDI._HOBBY', count: 1 }],
      problems: [],
    })
  })
})

describe('formatGedcomReport', () => {
  it('shows the file details, counts and problems with what each means', () => {
    const report = formatGedcomReport(
      summarise([...HEAD, '0 @F1@ FAM', '1 HUSB @I9@', '2 _FREL Natural', '0 TRLR']),
    )
    expect(report).toContain('GEDCOM version: 5.5.1')
    expect(report).toContain('Encoding: UTF-8')
    expect(report).toContain('Exported by: Family Program 9.2 (FAMILY_PROGRAM)')
    expect(report).toMatch(/FAM\s+1/)
    expect(report).toMatch(/FAM\.HUSB\._FREL\s+1/)
    expect(report).toMatch(/unresolved-pointer\s+1\s+line 9\b/)
    expect(report).toContain("a link to a record that isn't in the file")
  })

  it('lists up to five line numbers, and says when there are more', () => {
    const report = formatGedcomReport(
      summarise([
        ...HEAD,
        '0 @F1@ FAM',
        ...[1, 2, 3, 4, 5, 6].map((n) => `1 CHIL @I${n}@`),
        '0 TRLR',
      ]),
    )
    expect(report).toMatch(/unresolved-pointer\s+6\s+lines 9, 10, 11, 12, 13 and more/)
  })

  it('says when there are no problems', () => {
    expect(formatGedcomReport(summarise([...HEAD, '0 TRLR']))).toMatch(/Problems\s+None/)
  })

  it.each([
    ['empty-file', 'The file is empty.'],
    ['not-gedcom', "doesn't look like a GEDCOM file"],
    ['unsupported-encoding', 'ANSEL'],
    ['archive-not-supported', 'zip archive'],
  ] as const)('explains why a file cannot be read: %s', (error, words) => {
    expect(formatGedcomReport({ readable: false, error })).toContain(words)
  })

  it('never shows names, dates, places, notes, IDs or header details from the file', () => {
    // Distinctive made-up values in every field that could hold personal details.
    const secrets = {
      given: 'Zebulonius',
      surname: 'Quarkwhistle',
      date: 'Snowmelt',
      place: 'Glimmerford',
      note: 'Inkwellian',
      email: 'mailbox@@example.invalid',
      address: 'Lanternway',
      submitter: 'Wobblesworth',
      fileName: 'familyfile',
      copyright: 'Copyleftish',
      corporation: 'Porridgeworks',
      headNote: 'Headnotary',
      xref: 'Xsecretid',
      broken: 'Brokenvalue',
    }
    const lines = [
      '0 HEAD',
      '1 SOUR FAMILY_PROGRAM',
      '2 NAME Family Program',
      '2 VERS 9.2',
      `2 CORP ${secrets.corporation}`,
      `3 ADDR ${secrets.address}`,
      `1 FILE ${secrets.fileName}.ged`,
      `1 COPR ${secrets.copyright}`,
      `1 NOTE ${secrets.headNote}`,
      '1 SUBM @U1@',
      '1 GEDC',
      '2 VERS 5.5.1',
      '1 CHAR UTF-8',
      `0 @U1@ SUBM`,
      `1 NAME ${secrets.submitter}`,
      `0 @${secrets.xref}@ INDI`,
      `1 NAME ${secrets.given} /${secrets.surname}/`,
      '1 BIRT',
      `2 DATE (${secrets.date})`,
      `2 PLAC ${secrets.place}`,
      `1 NOTE ${secrets.note}`,
      `1 EMAIL ${secrets.email}`,
      `1 FAMS @${secrets.xref}F@`,
      `1 NA.ME ${secrets.broken}`,
      '0 TRLR',
    ]
    const report = formatGedcomReport(summarise(lines))
    expect(report).toMatch(/unresolved-pointer/)
    for (const [field, secret] of Object.entries(secrets)) {
      expect(report, field).not.toContain(secret.replace('@@', '@'))
    }
  })
})
