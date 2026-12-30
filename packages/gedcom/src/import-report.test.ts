import { describe, expect, it } from 'vitest'
import { formatImportReport } from './import-report.ts'
import { fixture, imported } from './test-helpers.ts'

// The import report (#41): plain data for Milestone 3's import job, and text for
// `pnpm gedcom-report`. In these files the first body line is line 5.

describe('the import report', () => {
  it('counts the people, families, sources, citations and notes imported', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 NOTE One.',
      '1 BIRT',
      '2 SOUR @S1@',
      '3 NOTE Two.',
      '0 @I2@ INDI',
      '1 SOUR A family Bible',
      '0 @F1@ FAM',
      '1 NOTE @N1@',
      '0 @S1@ SOUR',
      '1 TITL Parish registers',
      '0 @N1@ NOTE Three.',
    ])
    expect(result.report.counts).toEqual({
      people: 2,
      families: 1,
      sources: 2,
      citations: 2,
      notes: 3,
    })
  })

  it('counts what was kept raw by tag, most first, then by tag', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 _UID 1',
      '1 NAME Ann /Lee/',
      '2 ROMN Ann Lee',
      '1 BIRT',
      '2 AGNC Parish',
      '3 _NOTE Nested raw is not counted again',
      '0 @I2@ INDI',
      '1 _UID 2',
      '1 SOUR @S1@',
      '2 OBJE @M1@',
      '0 @S1@ SOUR',
      '1 TITL Registers',
      '1 _UID 3',
      '0 @M1@ OBJE',
      '1 FILE scan.jpg',
    ])
    // Raw structures on people, names, events, citations and sources, and whole records.
    expect(result.report.keptRaw).toEqual([
      { tag: '_UID', count: 3 },
      { tag: 'OBJE', count: 2 },
      { tag: 'AGNC', count: 1 },
      { tag: 'ROMN', count: 1 },
    ])
  })

  it('counts warnings by code, most first, with the first five line numbers of each', () => {
    const result = imported([
      ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`0 @I${n}@ INDI`, '1 SEX Q']),
      '0 @I7@ INDI',
      '1 FAMC @F9@',
    ])
    expect(result.report.warnings).toEqual([
      { code: 'unrecognised-value', count: 6, lineNumbers: [6, 8, 10, 12, 14] },
      { code: 'dropped-link', count: 1, lineNumbers: [18] },
    ])
  })

  it('counts restrictions, unused shared notes and dropped change stamps', () => {
    const result = imported([
      '0 @I1@ INDI',
      '1 RESN privacy',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
      '0 @N1@ NOTE Used by nothing.',
      '1 CHAN',
      '2 DATE 1 JAN 2020',
    ])
    expect(result.report).toMatchObject({
      restrictedRecords: 1,
      unusedSharedNotes: 1,
      droppedChangeStamps: 2,
    })
  })

  it('is plain data that survives a round trip through JSON', () => {
    const { report } = fixture('sample-family-5.5.1.ged')
    expect(JSON.parse(JSON.stringify(report))).toEqual(report)
  })

  it('reports on the GEDCOM 5.5.1 sample family', () => {
    expect(fixture('sample-family-5.5.1.ged').report).toEqual({
      counts: { people: 40, families: 15, sources: 3, citations: 4, notes: 4 },
      unusedSharedNotes: 0,
      restrictedRecords: 1,
      droppedChangeStamps: 0,
      // I1's _UID became its ID (#194); I10's and I28's are other programs' IDs.
      keptRaw: [
        { tag: '_UID', count: 2 },
        { tag: 'ASSO', count: 1 },
        { tag: 'OBJE', count: 1 },
        { tag: 'REPO', count: 1 },
        { tag: 'RESN', count: 1 },
        { tag: 'SUBM', count: 1 },
      ],
      warnings: [{ code: 'text-only-citation', count: 1, lineNumbers: [286] }],
      problems: [],
    })
  })

  it('reports on the GEDCOM 7.0 sample family', () => {
    expect(fixture('sample-family-7.0.ged').report).toEqual({
      counts: { people: 10, families: 5, sources: 1, citations: 1, notes: 3 },
      unusedSharedNotes: 0,
      restrictedRecords: 0,
      droppedChangeStamps: 0,
      // Augustin's UID became his ID (#194).
      keptRaw: [
        { tag: 'REPO', count: 1 },
        { tag: '_HOBBY', count: 1 },
      ],
      warnings: [],
      problems: [],
    })
  })
})

describe('formatImportReport', () => {
  it('shows the counts, what was kept raw, and each warning with what it means', () => {
    const text = formatImportReport(fixture('sample-family-5.5.1.ged').report)
    expect(text).toMatch(/People\s+40/)
    expect(text).toMatch(/Families\s+15/)
    expect(text).toMatch(/Sources\s+3/)
    expect(text).toMatch(/Citations\s+4/)
    expect(text).toMatch(/Notes\s+4/)
    expect(text).toMatch(/_UID\s+2/)
    expect(text).toMatch(/text-only-citation\s+1\s+line 286/)
    expect(text).toContain('a citation with text instead of a source, which became a new source')
  })

  it('warns that records marked private in the old program will be visible to every member', () => {
    const text = formatImportReport(fixture('sample-family-5.5.1.ged').report)
    expect(text).toMatch(/Restricted records\s+1/)
    expect(text).toContain('every member of the tree will see them')
  })

  it('says when there are no warnings', () => {
    expect(formatImportReport(fixture('sample-family-7.0.ged').report)).toMatch(/Warnings\s+None/)
  })

  it('explains each warning in words', () => {
    const result = imported(['0 @I1@ INDI', '1 SEX Q', '1 SOUR A family Bible', '0 @S1@ SOUR'])
    const text = formatImportReport(result.report)
    expect(text).toContain("a value that isn't one GEDCOM allows")
    expect(text).toContain('a source with no title, now called "Untitled source"')
  })

  it('never contains text from the file, in the warnings, the report or its text', () => {
    // Distinctive made-up values everywhere text can go.
    const secret = 'Quillsecret'
    const result = imported([
      '0 @I1@ INDI',
      `1 NAME ${secret} /${secret}/`,
      `1 SEX ${secret}`,
      '1 BIRT',
      `2 DATE ${secret} 1900`,
      `2 PLAC ${secret}`,
      `2 SOUR ${secret}`,
      `3 TEXT ${secret}`,
      `1 SOUR @S1@`,
      `2 PAGE ${secret}`,
      `2 QUAY ${secret}`,
      `1 NOTE ${secret}`,
      `2 SOUR @S1@`,
      `1 NOTE @N9@`,
      `1 _SECRET ${secret}`,
      `1 RESN ${secret}`,
      '0 @S1@ SOUR',
      `1 AUTH ${secret}`,
      `1 REPO @R1@`,
      `0 @R1@ REPO`,
      `1 ADDR ${secret}`,
      `0 @N1@ NOTE ${secret}`,
      `1 REFN ${secret}`,
    ])
    expect(result.warnings.length).toBeGreaterThan(5)
    expect(JSON.stringify(result.warnings)).not.toContain(secret)
    expect(JSON.stringify(result.report)).not.toContain(secret)
    expect(formatImportReport(result.report)).not.toContain(secret)
  })
})
