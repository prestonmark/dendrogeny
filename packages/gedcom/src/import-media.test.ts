import { describe, expect, it } from 'vitest'
import { importGedcom, type ImportedTree } from './import.ts'
import { fileFrom, idMaker, person, uuid } from './test-helpers.ts'

// Media in a file going back into the tree it was downloaded from (ADR 0015, #244): what the
// tree has already is left out, and everything else is kept raw. Made-up people and files.

const OWN = uuid(301)
const OTHER = uuid(302)
const uid = (id: string) => id.replaceAll('-', '').toUpperCase()

const read = (lines: string[], ownMedia?: string[]): ImportedTree =>
  importGedcom(fileFrom(lines), {
    newId: idMaker(),
    ...(ownMedia && { ownMedia: new Set(ownMedia) }),
  })

/** Every media link anywhere in the tree, by what it points to. */
function links(tree: ImportedTree): string[] {
  const found: string[] = []
  JSON.stringify(tree, (_key, value: unknown) => {
    if (typeof value === 'object' && value !== null && 'pointer' in value && 'tag' in value) {
      found.push(`${String(value.tag)} ${String(value.pointer)}`)
    }
    return value
  })
  return found
}

const LINES = [
  '0 @I1@ INDI',
  '1 NAME Ada /Fernsby/',
  '1 OBJE @M1@',
  '2 _PRIM Y',
  '1 OBJE @M2@',
  '1 BIRT',
  '2 DATE 1850',
  '2 OBJE @M1@',
  '1 FAMS @F1@',
  '0 @F1@ FAM',
  '1 HUSB @I1@',
  '1 OBJE @M1@',
  '0 @S1@ SOUR',
  '1 TITL Register',
  '1 OBJE @M1@',
  '0 @M1@ OBJE',
  '1 FILE media/one.jpg',
  `1 _UID ${uid(OWN)}`,
  '0 @M2@ OBJE',
  '1 FILE media/two.jpg',
  `1 _UID ${uid(OTHER)}`,
  '0 @X1@ _ALBUM',
  '1 OBJE @M1@',
  '1 OBJE @M2@',
]

describe('media the tree has already', () => {
  it('is left out, with every link to it, wherever it is', () => {
    const tree = read(LINES, [OWN])
    expect(tree.otherRecords.map(({ tag, xref }) => `${tag} ${xref ?? ''}`)).toEqual([
      'OBJE M2',
      '_ALBUM X1',
    ])
    expect(links(tree)).toEqual(['OBJE M2', 'OBJE M2'])
    // Nothing is left where there were only such links.
    const ada = person(tree, 'I1')
    expect(ada.events).toMatchObject([
      { type: 'birth', date: { kind: 'date', date: { year: 1850 } } },
    ])
    expect(ada.events?.[0]?.raw).toBeUndefined()
    expect(tree.families[0]?.raw).toBeUndefined()
    expect(tree.sources[0]?.raw).toBeUndefined()
  })

  it("isn't counted as kept, or warned about", () => {
    const { report, warnings } = read(LINES, [OWN])
    expect(report.keptRaw).toEqual([
      { tag: 'OBJE', count: 2 },
      { tag: '_ALBUM', count: 1 },
    ])
    expect(warnings).toEqual([])
    expect(report.problems).toEqual([])
  })

  it('is known by its permanent ID only, however it is written', () => {
    for (const line of [`1 _UID ${OWN}`, `1 _UID ${uid(OWN)}1A2B`, `1 UID ${OWN}`]) {
      const own = read(['0 @M1@ OBJE', '1 FILE media/one.jpg', line], [OWN])
      expect(own.otherRecords, line).toEqual([])
    }
    // A file another program names the same is another file.
    const named = read(['0 @M1@ OBJE', `1 FILE media/${OWN}.jpg`], [OWN])
    expect(named.otherRecords).toHaveLength(1)
  })

  it('is only media: another kind of record with the same ID stays', () => {
    const tree = read(['0 @I1@ INDI', '1 NAME Ada /Fernsby/', `1 _UID ${uid(OWN)}`], [OWN])
    expect(tree.people.map(({ id }) => id)).toEqual([OWN])
  })

  it('changes nothing else the file holds', () => {
    const without = LINES.filter((line) => !/@M1@|_PRIM|one\.jpg/.test(line)).filter(
      (line) => line !== `1 _UID ${uid(OWN)}`,
    )
    const { report: withReport, ...withOwn } = read(LINES, [OWN])
    const { report, ...rest } = read(without, [OWN])
    expect(withOwn).toEqual(rest)
    expect(withReport).toEqual(report)
  })
})

describe('media the tree lacks', () => {
  it('is kept raw with its links, as in a file from any other program', () => {
    const tree = read(LINES, [uuid(399)])
    expect(tree).toEqual(read(LINES))
    expect(tree.otherRecords.map(({ xref }) => xref)).toEqual(['M1', 'M2', 'X1'])
    expect(links(tree)).toHaveLength(7)
  })
})
