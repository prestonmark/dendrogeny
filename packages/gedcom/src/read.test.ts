import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readGedcom, type GedcomFile, type GedcomNode } from './read.ts'

// --- Helpers that build synthetic files as bytes ---

const encoder = new TextEncoder()

interface TextOptions {
  version?: string
  /** `null` leaves out the CHAR line. */
  charset?: string | null
  eol?: string
}

/** A minimal file: HEAD (with the given version and character set), the body lines, TRLR. */
function gedcomText(
  body: string[],
  { version = '5.5.1', charset = 'UTF-8', eol = '\n' }: TextOptions = {},
): string {
  const head = ['0 HEAD', '1 GEDC', `2 VERS ${version}`, '2 FORM LINEAGE-LINKED']
  if (charset !== null) head.push(`1 CHAR ${charset}`)
  return [...head, ...body, '0 TRLR'].join(eol) + eol
}

function utf8(text: string, { bom = false } = {}): Uint8Array {
  const bytes = encoder.encode(text)
  return bom ? new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]) : bytes
}

function utf16(text: string, endian: 'LE' | 'BE'): Uint8Array {
  const bytes = [endian === 'LE' ? 0xff : 0xfe, endian === 'LE' ? 0xfe : 0xff]
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (endian === 'LE') bytes.push(code & 0xff, code >> 8)
    else bytes.push(code >> 8, code & 0xff)
  }
  return new Uint8Array(bytes)
}

/** Single-byte text: each character's code becomes one byte, as Windows-1252 or ASCII would store it. */
function singleByte(text: string, extra: Record<string, number> = {}): Uint8Array {
  return Uint8Array.from(Array.from(text), (char) => extra[char] ?? char.charCodeAt(0))
}

function read(bytes: Uint8Array): GedcomFile {
  const result = readGedcom(bytes)
  if (!result.ok) throw new Error(`expected the file to be read, got: ${result.error}`)
  return result.file
}

function readText(body: string[], options?: TextOptions): GedcomFile {
  return read(utf8(gedcomText(body, options)))
}

function problemCodes(file: GedcomFile): string[] {
  return file.problems.map((problem) => problem.code)
}

/** The first record's first child with this tag. */
function child(node: GedcomNode | undefined, tag: string): GedcomNode | undefined {
  return node?.children.find((candidate) => candidate.tag === tag)
}

const PERSON = ['0 @I1@ INDI', '1 NAME Zoë /Émile/']

// --- Tests ---

describe('readGedcom: encodings', () => {
  it('reads UTF-8 without a byte-order mark', () => {
    const file = readText(PERSON)
    expect(file.encoding).toBe('UTF-8')
    expect(child(file.records[0], 'NAME')?.value).toBe('Zoë /Émile/')
    expect(file.problems).toEqual([])
  })

  it('reads UTF-8 with a byte-order mark, which is not part of the first line', () => {
    const file = read(utf8(gedcomText(PERSON), { bom: true }))
    expect(file.encoding).toBe('UTF-8')
    expect(file.head.tag).toBe('HEAD')
    expect(file.problems).toEqual([])
  })

  it.each(['LE', 'BE'] as const)('reads UTF-16 %s with a byte-order mark', (endian) => {
    const file = read(utf16(gedcomText(PERSON, { charset: 'UNICODE' }), endian))
    expect(file.encoding).toBe(`UTF-16${endian}`)
    expect(child(file.records[0], 'NAME')?.value).toBe('Zoë /Émile/')
    expect(file.problems).toEqual([])
  })

  it('reads ANSI as Windows-1252', () => {
    const text = gedcomText(['0 @I1@ INDI', '1 NAME Zoë /Émile/', '1 NOTE Paid €5'], {
      charset: 'ANSI',
    })
    const file = read(singleByte(text, { ë: 0xeb, É: 0xc9, '€': 0x80 }))
    expect(file.encoding).toBe('WINDOWS-1252')
    expect(child(file.records[0], 'NAME')?.value).toBe('Zoë /Émile/')
    expect(child(file.records[0], 'NOTE')?.value).toBe('Paid €5')
  })

  it('reads ASCII', () => {
    const file = read(
      singleByte(gedcomText(['0 @I1@ INDI', '1 NAME Ann /Lee/'], { charset: 'ASCII' })),
    )
    expect(file.encoding).toBe('ASCII')
    expect(file.problems).toEqual([])
  })

  it('accepts the character set name in any case and with spaces around it', () => {
    const file = readText(PERSON, { charset: ' utf-8 ' })
    expect(file.encoding).toBe('UTF-8')
    expect(file.problems).toEqual([])
  })

  it('lets a byte-order mark win over the declared character set', () => {
    const file = read(utf8(gedcomText(PERSON, { charset: 'ANSI' }), { bom: true }))
    expect(file.encoding).toBe('UTF-8')
    expect(child(file.records[0], 'NAME')?.value).toBe('Zoë /Émile/')
  })

  it.each([
    ['missing', null],
    ['unknown', 'IBMPC'],
  ])('falls back to UTF-8 with a warning when the character set is %s', (_case, charset) => {
    const file = readText(PERSON, { charset })
    expect(file.encoding).toBe('UTF-8')
    expect(problemCodes(file)).toEqual(['unknown-encoding'])
  })

  it('reads a file declared as UTF-8 that is not valid UTF-8 as Windows-1252, with a warning', () => {
    const file = read(singleByte(gedcomText(PERSON), { ë: 0xeb, É: 0xc9 }))
    expect(file.encoding).toBe('WINDOWS-1252')
    expect(child(file.records[0], 'NAME')?.value).toBe('Zoë /Émile/')
    expect(problemCodes(file)).toEqual(['invalid-utf-8'])
  })

  it('refuses ANSEL instead of misreading it', () => {
    expect(readGedcom(singleByte(gedcomText(PERSON, { charset: 'ANSEL' })))).toEqual({
      ok: false,
      error: 'unsupported-encoding',
    })
  })

  it('reads GEDCOM 7 as UTF-8 without needing a character set', () => {
    const file = readText(PERSON, { version: '7.0', charset: null })
    expect(file.encoding).toBe('UTF-8')
    expect(file.problems).toEqual([])
  })
})

describe('readGedcom: line endings', () => {
  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('reads %s line endings', (_name, eol) => {
    const file = readText(['0 @I1@ INDI', '1 NAME Ann /Lee/', '1 SEX F'], { eol })
    expect(file.records[0]?.children.map((node) => node.tag)).toEqual(['NAME', 'SEX'])
    expect(file.records[0]?.lineNumber).toBe(6)
  })

  it('reads line endings mixed in one file, counting lines the same way', () => {
    const text = '0 HEAD\r\n1 GEDC\n2 VERS 5.5.1\r1 CHAR UTF-8\r\n0 @I1@ INDI\n1 SEX F\r0 TRLR\n'
    const file = read(utf8(text))
    expect(file.records[0]).toMatchObject({ lineNumber: 5, tag: 'INDI' })
    expect(child(file.records[0], 'SEX')?.lineNumber).toBe(6)
  })

  it('ignores blank lines, including at the end, but still counts them', () => {
    const file = read(utf8(gedcomText(['', '0 @I1@ INDI', '   ', '1 SEX F']) + '\n\n'))
    expect(file.problems).toEqual([])
    expect(child(file.records[0], 'SEX')?.lineNumber).toBe(9)
  })
})

describe('readGedcom: structure', () => {
  it('nests each line under the line above it with a lower level', () => {
    const file = readText([
      '0 @I1@ INDI',
      '1 BIRT',
      '2 DATE 1 JAN 1900',
      '2 PLAC Esterland',
      '1 SEX F',
    ])
    expect(file.records).toEqual([
      {
        lineNumber: 6,
        xref: 'I1',
        tag: 'INDI',
        children: [
          {
            lineNumber: 7,
            tag: 'BIRT',
            children: [
              { lineNumber: 8, tag: 'DATE', value: '1 JAN 1900', children: [] },
              { lineNumber: 9, tag: 'PLAC', value: 'Esterland', children: [] },
            ],
          },
          { lineNumber: 10, tag: 'SEX', value: 'F', children: [] },
        ],
      },
    ])
  })

  it('returns HEAD separately and leaves HEAD and TRLR out of the records', () => {
    const file = readText(['0 @I1@ INDI', '0 @F1@ FAM', '0 @S1@ SOUR'])
    expect(file.head.tag).toBe('HEAD')
    expect(child(file.head, 'GEDC')?.children[0]).toMatchObject({ tag: 'VERS', value: '5.5.1' })
    expect(file.records.map((record) => record.xref)).toEqual(['I1', 'F1', 'S1'])
  })

  it('keeps pointers to other records', () => {
    const file = readText(['0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @VOID@'])
    expect(child(file.records[0], 'HUSB')).toMatchObject({ pointer: 'I1' })
    expect(child(file.records[0], 'WIFE')).toMatchObject({ pointer: 'VOID' })
  })
})

describe('readGedcom: continuation lines', () => {
  it('joins CONT with a line break and CONC without one', () => {
    const file = readText([
      '0 @I1@ INDI',
      '1 NOTE The mill was rebuilt',
      '2 CONC  after the flo',
      '2 CONC od.',
      '2 CONT It burned again later.',
    ])
    expect(child(file.records[0], 'NOTE')).toEqual({
      lineNumber: 7,
      tag: 'NOTE',
      value: 'The mill was rebuilt after the flood.\nIt burned again later.',
      children: [],
    })
  })

  it('keeps spaces at the join exactly as written', () => {
    const file = readText([
      '0 @I1@ INDI',
      '1 NOTE ends with a space ',
      '2 CONC  and starts with one',
    ])
    expect(child(file.records[0], 'NOTE')?.value).toBe('ends with a space  and starts with one')
  })

  it('turns an empty CONT into an empty line, and continues a line with no value', () => {
    const file = readText(['0 @I1@ INDI', '1 NOTE', '2 CONT first', '2 CONT', '2 CONT third'])
    expect(child(file.records[0], 'NOTE')?.value).toBe('\nfirst\n\nthird')
  })

  it('continues a record value at level 0', () => {
    const file = readText(['0 @N1@ NOTE Shared note', '1 CONT second line'])
    expect(file.records[0]?.value).toBe('Shared note\nsecond line')
  })

  it('keeps other children next to continuation lines', () => {
    const file = readText(['0 @I1@ INDI', '1 NOTE one', '2 CONT two', '2 SOUR @S1@', '0 @S1@ SOUR'])
    expect(child(file.records[0], 'NOTE')?.children.map((node) => node.tag)).toEqual(['SOUR'])
  })

  it('joins CONC in a GEDCOM 7 file but reports it, because 7.0 removed CONC', () => {
    const file = readText(['0 @I1@ INDI', '1 NOTE half', '2 CONC way'], {
      version: '7.0',
      charset: null,
    })
    expect(child(file.records[0], 'NOTE')?.value).toBe('halfway')
    expect(file.problems).toEqual([{ code: 'conc-in-gedcom-7', lineNumber: 7 }])
  })

  it('reports a continuation line with nothing to continue, and skips it', () => {
    const file = readText(['0 CONT stray'])
    expect(file.records).toEqual([])
    expect(file.problems).toEqual([{ code: 'misplaced-continuation', lineNumber: 6 }])
  })
})

describe('readGedcom: escapes', () => {
  it('decodes every @@ to @ in GEDCOM 5.5.1', () => {
    const file = readText(['0 @I1@ INDI', '1 EMAIL ann@@example.com', '2 CONT @@second'])
    expect(child(file.records[0], 'EMAIL')?.value).toBe('ann@example.com\n@second')
  })

  it('decodes only a leading @@ in GEDCOM 7, where other @ signs are written once', () => {
    const file = readText(['0 @I1@ INDI', '1 NOTE @@home and a@@b', '2 CONT @@second'], {
      version: '7.0',
      charset: null,
    })
    expect(child(file.records[0], 'NOTE')?.value).toBe('@home and a@@b\n@second')
  })

  it('leaves calendar escapes in dates for the date parser', () => {
    const file = readText(['0 @I1@ INDI', '1 BIRT', '2 DATE @#DJULIAN@ 1 JAN 1700'])
    expect(child(child(file.records[0], 'BIRT'), 'DATE')?.value).toBe('@#DJULIAN@ 1 JAN 1700')
  })
})

describe('readGedcom: versions', () => {
  it.each([
    ['5.5.1', '5.5.1'],
    ['5.5', '5.5.1'],
    ['5.5.5', '5.5.1'],
    ['7.0', '7.0'],
    ['7.0.14', '7.0'],
  ])('reads version %s as %s', (declared, expected) => {
    const file = readText(PERSON, { version: declared })
    expect(file.version).toBe(expected)
    expect(file.problems).toEqual([])
  })

  it('reads an unknown version as 5.5.1, with a warning', () => {
    const file = readText(PERSON, { version: '4.0' })
    expect(file.version).toBe('5.5.1')
    expect(problemCodes(file)).toEqual(['unknown-version'])
  })

  it('reads a file with no version as 5.5.1, with a warning', () => {
    const file = read(utf8('0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n0 TRLR\n'))
    expect(file.version).toBe('5.5.1')
    expect(problemCodes(file)).toEqual(['unknown-version'])
  })
})

describe('readGedcom: problems', () => {
  it('skips an invalid line and keeps reading', () => {
    const file = readText(['0 @I1@ INDI', '1 NA.ME broken', '1 SEX F'])
    expect(file.problems).toEqual([{ code: 'invalid-line', lineNumber: 7 }])
    expect(file.records[0]?.children.map((node) => node.tag)).toEqual(['SEX'])
  })

  it('places a line that skips a level under the line above it', () => {
    const file = readText(['0 @I1@ INDI', '1 BIRT', '3 DATE 1900'])
    expect(file.problems).toEqual([{ code: 'level-skipped', lineNumber: 8 }])
    expect(child(child(file.records[0], 'BIRT'), 'DATE')?.value).toBe('1900')
  })

  it('skips lines before HEAD, reporting the first one', () => {
    const file = read(utf8('junk line\n0 @I0@ INDI\n' + gedcomText(PERSON)))
    expect(file.problems).toEqual([{ code: 'content-before-head', lineNumber: 1 }])
    expect(file.records.map((record) => record.xref)).toEqual(['I1'])
  })

  it('reports a missing TRLR but keeps every record', () => {
    const file = read(utf8('0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 SEX F\n'))
    expect(file.problems).toEqual([{ code: 'missing-trailer' }])
    expect(file.records).toHaveLength(1)
  })

  it('ignores lines after TRLR, reporting the first one', () => {
    const file = read(utf8(gedcomText(PERSON) + '0 @I2@ INDI\n1 SEX M\n'))
    expect(file.problems).toEqual([{ code: 'content-after-trailer', lineNumber: 9 }])
    expect(file.records).toHaveLength(1)
  })

  it('reports a pointer to a record that does not exist, and keeps it for the importer', () => {
    const file = readText(['0 @F1@ FAM', '1 HUSB @I9@'])
    expect(file.problems).toEqual([{ code: 'unresolved-pointer', lineNumber: 7 }])
    expect(child(file.records[0], 'HUSB')?.pointer).toBe('I9')
  })

  it('reports each unresolved pointer, in line order', () => {
    const file = readText(['0 @F1@ FAM', '1 HUSB @I8@', '1 WIFE @I9@', '1 CHIL @I8@'])
    expect(file.problems).toEqual([
      { code: 'unresolved-pointer', lineNumber: 7 },
      { code: 'unresolved-pointer', lineNumber: 8 },
      { code: 'unresolved-pointer', lineNumber: 9 },
    ])
  })

  it('resolves pointers to records later in the file, and from HEAD', () => {
    const text = [
      '0 HEAD',
      '1 GEDC',
      '2 VERS 5.5.1',
      '1 CHAR UTF-8',
      '1 SUBM @U1@',
      '0 @I1@ INDI',
      '1 FAMS @F1@',
      '0 @F1@ FAM',
      '1 HUSB @I1@',
      '0 @U1@ SUBM',
      '0 TRLR',
    ].join('\n')
    expect(read(utf8(text)).problems).toEqual([])
  })

  it('does not report the GEDCOM 7 void pointer', () => {
    const file = readText(['0 @F1@ FAM', '1 WIFE @VOID@'], { version: '7.0', charset: null })
    expect(file.problems).toEqual([])
  })

  it('reports a duplicate record ID and keeps both records for the importer to decide', () => {
    const file = readText(['0 @I1@ INDI', '1 SEX F', '0 @I1@ INDI', '1 SEX M'])
    expect(file.problems).toEqual([{ code: 'duplicate-xref', lineNumber: 8 }])
    expect(file.records).toHaveLength(2)
  })

  it('never puts text from the file into a problem', () => {
    const secret = 'Quillsecret'
    const text =
      `${secret}\n` +
      gedcomText(
        [
          `0 @${secret}@ INDI`,
          `1 FAMC @${secret}F@`,
          `1 NA.ME ${secret}`,
          `0 @${secret}@ INDI`,
          `3 NOTE ${secret}`,
          `0 CONT ${secret}`,
        ],
        { version: secret },
      ) +
      `1 NOTE ${secret}\n`
    const file = read(utf8(text))
    expect(file.problems.length).toBeGreaterThan(5)
    for (const problem of file.problems) {
      expect(Object.keys(problem).sort()).toEqual(
        'lineNumber' in problem ? ['code', 'lineNumber'] : ['code'],
      )
      expect(JSON.stringify(problem)).not.toContain(secret)
    }
  })
})

describe('readGedcom: files it cannot read', () => {
  it('refuses an empty file', () => {
    expect(readGedcom(new Uint8Array())).toEqual({ ok: false, error: 'empty-file' })
    expect(readGedcom(utf8('\n \r\n'))).toEqual({ ok: false, error: 'empty-file' })
  })

  it('refuses a file with no HEAD record', () => {
    expect(readGedcom(utf8('name,born\nAnn Lee,1900\n'))).toEqual({
      ok: false,
      error: 'not-gedcom',
    })
  })

  it('refuses a zip archive such as GEDZIP, with its own reason', () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00])
    expect(readGedcom(zip)).toEqual({ ok: false, error: 'archive-not-supported' })
  })
})

describe('readGedcom: the synthetic sample families', () => {
  const fixture = (name: string) =>
    read(
      new Uint8Array(readFileSync(new URL(`../../../fixtures/synthetic/${name}`, import.meta.url))),
    )
  const count = (file: GedcomFile, tag: string) =>
    file.records.filter((record) => record.tag === tag).length

  it('reads the GEDCOM 5.5.1 family with no problems', () => {
    const file = fixture('sample-family-5.5.1.ged')
    expect(file).toMatchObject({ version: '5.5.1', encoding: 'UTF-8', problems: [] })
    expect([
      count(file, 'INDI'),
      count(file, 'FAM'),
      count(file, 'SOUR'),
      count(file, 'NOTE'),
    ]).toEqual([40, 15, 2, 1])
    const nathaniel = file.records.find((record) => record.xref === 'I5')
    expect(child(nathaniel, 'NOTE')?.value).toBe(
      'Nathaniel ran the mill at Mossbury for thirty-five years and rebuilt the wheel after the flood of 1771.\n' +
        'He kept the mill accounts himself, in a hand nobody else could read.',
    )
  })

  it('reads the GEDCOM 7.0 family with no problems', () => {
    const file = fixture('sample-family-7.0.ged')
    expect(file).toMatchObject({ version: '7.0', encoding: 'UTF-8', problems: [] })
    expect([count(file, 'INDI'), count(file, 'FAM'), count(file, 'SNOTE')]).toEqual([10, 5, 1])
  })
})

describe('readGedcom: speed', () => {
  it('reads a 10 MB file quickly', () => {
    const person = (n: number) => [
      `0 @I${n}@ INDI`,
      `1 NAME Person${n} /Synthetic/`,
      '1 SEX U',
      '1 BIRT',
      '2 DATE 1 JAN 1900',
      '2 PLAC Little Mossbury, Quarrel County, Esterland',
      '1 NOTE A synthetic person used only to measure how fast files are read.',
      '2 CONT It has a second line of note text as well.',
    ]
    const body: string[] = []
    let size = 0
    for (let n = 1; size < 10_500_000; n++) {
      for (const line of person(n)) {
        body.push(line)
        size += line.length + 1
      }
    }
    const bytes = utf8(gedcomText(body))
    expect(bytes.length).toBeGreaterThan(10_000_000)

    const started = performance.now()
    const file = read(bytes)
    const elapsed = performance.now() - started

    expect(file.problems).toEqual([])
    // Under a second on a laptop; the margin allows for slow CI machines.
    expect(elapsed).toBeLessThan(5_000)
  })
})
