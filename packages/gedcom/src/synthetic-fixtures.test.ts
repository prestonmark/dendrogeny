import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseLine, type GedcomLine } from './line.ts'

// Checks that the shared sample files in fixtures/synthetic/ are well formed and
// consistent, so tests in later issues can rely on them.

const FIXTURES = new URL('../../../fixtures/synthetic/', import.meta.url)

const FILES = [
  { name: 'sample-family-5.5.1.ged', version: '5.5.1', people: 40, families: 15 },
  { name: 'sample-family-7.0.ged', version: '7.0', people: 10, families: 5 },
] as const

function readLines(name: string): string[] {
  const text = readFileSync(new URL(name, FIXTURES), 'utf8')
  return text
    .split(/\r\n|\r|\n/)
    .filter((line, index, all) => line !== '' || index < all.length - 1)
}

function parseAll(name: string): GedcomLine[] {
  return readLines(name).map((text, index) => {
    const result = parseLine(text, index + 1)
    if (!result.ok) throw new Error(`${name} line ${result.lineNumber}: ${result.error}`)
    return result.line
  })
}

/** Level-0 records with the lines that belong to each, keyed by cross-reference. */
function records(lines: GedcomLine[]): Map<string, GedcomLine[]> {
  const byXref = new Map<string, GedcomLine[]>()
  let current: GedcomLine[] | undefined
  for (const line of lines) {
    if (line.level === 0) {
      current = []
      if (line.xref !== undefined) byXref.set(line.xref, current)
    }
    current?.push(line)
  }
  return byXref
}

function pointersAt(record: GedcomLine[], tag: string): string[] {
  return record
    .filter((line) => line.level === 1 && line.tag === tag && line.pointer !== undefined)
    .flatMap((line) => (line.pointer === 'VOID' ? [] : [line.pointer as string]))
}

describe.each(FILES)('$name', ({ name, version, people, families }) => {
  const lines = parseAll(name)
  const byXref = records(lines)
  const ofType = (tag: string) =>
    [...byXref.entries()].filter(([, record]) => record[0]?.tag === tag)

  it('has only valid GEDCOM lines, from HEAD to TRLR', () => {
    expect(lines[0]).toMatchObject({ level: 0, tag: 'HEAD' })
    expect(lines.at(-1)).toMatchObject({ level: 0, tag: 'TRLR' })
  })

  it(`declares GEDCOM ${version}`, () => {
    const gedc = lines.findIndex((line) => line.level === 1 && line.tag === 'GEDC')
    expect(lines[gedc + 1]).toMatchObject({ level: 2, tag: 'VERS', value: version })
  })

  it('never jumps more than one level deeper', () => {
    for (const [index, line] of lines.entries()) {
      const previous = lines[index - 1]
      if (previous)
        expect(line.level, `line ${line.lineNumber}`).toBeLessThanOrEqual(previous.level + 1)
    }
  })

  it('has unique record cross-references', () => {
    const xrefs = lines.flatMap((line) => (line.xref === undefined ? [] : [line.xref]))
    expect(new Set(xrefs).size).toBe(xrefs.length)
  })

  it('only points to records that exist', () => {
    for (const line of lines) {
      if (line.pointer === undefined || line.pointer === 'VOID') continue
      expect(byXref.has(line.pointer), `line ${line.lineNumber} points to ${line.pointer}`).toBe(
        true,
      )
    }
  })

  it('has the documented number of people and families', () => {
    expect(ofType('INDI')).toHaveLength(people)
    expect(ofType('FAM')).toHaveLength(families)
  })

  it('links every family member in both directions', () => {
    for (const [familyId, family] of ofType('FAM')) {
      for (const partner of [...pointersAt(family, 'HUSB'), ...pointersAt(family, 'WIFE')]) {
        expect(
          pointersAt(byXref.get(partner) ?? [], 'FAMS'),
          `${partner} in ${familyId}`,
        ).toContain(familyId)
      }
      for (const child of pointersAt(family, 'CHIL')) {
        expect(pointersAt(byXref.get(child) ?? [], 'FAMC'), `${child} in ${familyId}`).toContain(
          familyId,
        )
      }
    }
    for (const [personId, person] of ofType('INDI')) {
      for (const familyId of pointersAt(person, 'FAMS')) {
        const family = byXref.get(familyId) ?? []
        expect([...pointersAt(family, 'HUSB'), ...pointersAt(family, 'WIFE')], personId).toContain(
          personId,
        )
      }
      for (const familyId of pointersAt(person, 'FAMC')) {
        expect(pointersAt(byXref.get(familyId) ?? [], 'CHIL'), personId).toContain(personId)
      }
    }
  })
})

describe('sample-family-5.5.1.ged', () => {
  it('keeps every line within the 5.5.1 limit of 255 characters', () => {
    for (const [index, text] of readLines('sample-family-5.5.1.ged').entries()) {
      expect(text.length, `line ${index + 1}`).toBeLessThanOrEqual(255)
    }
  })
})

describe('sample-family-7.0.ged', () => {
  it('uses no structures that GEDCOM 7.0 removed', () => {
    const tags = new Set(parseAll('sample-family-7.0.ged').map((line) => line.tag))
    expect(tags).not.toContain('CONC')
    expect(tags).not.toContain('CHAR')
  })
})
