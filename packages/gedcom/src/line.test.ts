import { describe, expect, it } from 'vitest'
import { parseLine } from './line.ts'

function parsed(text: string) {
  const result = parseLine(text, 7)
  if (!result.ok) throw new Error(`expected a valid line, got: ${result.error}`)
  return result.line
}

describe('parseLine', () => {
  it('reads a level and tag with no value', () => {
    expect(parsed('0 HEAD')).toEqual({ lineNumber: 7, level: 0, tag: 'HEAD' })
  })

  it('reads a record cross-reference', () => {
    expect(parsed('0 @I1@ INDI')).toEqual({ lineNumber: 7, level: 0, xref: 'I1', tag: 'INDI' })
  })

  it('reads a value that points to another record', () => {
    expect(parsed('1 FAMC @F12@')).toEqual({ lineNumber: 7, level: 1, tag: 'FAMC', pointer: 'F12' })
  })

  it('treats the GEDCOM 7 void pointer as a pointer', () => {
    expect(parsed('1 HUSB @VOID@').pointer).toBe('VOID')
  })

  it('keeps text values exactly, including inner and trailing spaces', () => {
    expect(parsed('1 NAME John  /Smith/ ').value).toBe('John  /Smith/ ')
  })

  it('keeps leading spaces of a continuation value', () => {
    expect(parsed('2 CONT    indented text').value).toBe('   indented text')
  })

  it('does not mistake a calendar escape for a pointer', () => {
    const line = parsed('2 DATE @#DJULIAN@ 1 JAN 1700')
    expect(line.pointer).toBeUndefined()
    expect(line.value).toBe('@#DJULIAN@ 1 JAN 1700')
  })

  it('leaves @@ escapes for later decoding', () => {
    expect(parsed('1 EMAIL someone@@example.com').value).toBe('someone@@example.com')
  })

  it('accepts extension tags', () => {
    expect(parsed('1 _UID 1234ABCD').tag).toBe('_UID')
  })

  it('tolerates indentation and stray carriage returns from older files', () => {
    expect(parsed('    2 DATE 1 JAN 1900\r')).toEqual({
      lineNumber: 7,
      level: 2,
      tag: 'DATE',
      value: '1 JAN 1900',
    })
  })

  it('treats an empty value as no value', () => {
    expect(parsed('1 BIRT ').value).toBeUndefined()
  })

  it.each([
    ['an empty line', ''],
    ['a line with only spaces', '   '],
    ['a missing level', 'HEAD'],
    ['a missing tag', '1'],
    ['a negative level', '-1 NAME Bob'],
    ['a level that is too deep', '100 NAME Bob'],
    ['a tag with punctuation', '1 NA.ME Bob'],
    ['an unterminated cross-reference', '0 @I1 INDI'],
  ])('rejects %s', (_description, text) => {
    const result = parseLine(text, 3)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.lineNumber).toBe(3)
  })
})
