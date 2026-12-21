/**
 * One line of a GEDCOM file, before lines are grouped into records.
 *
 * Grammar (GEDCOM 7, section 1.2): `Level D [Xref D] Tag [D LineVal] EOL`.
 * The parser is deliberately lenient about whitespace, because many GEDCOM 5.5.1
 * files in the wild indent lines or pad delimiters.
 */
export interface GedcomLine {
  lineNumber: number
  level: number
  /** Cross-reference identifier of the record, without the surrounding `@`. */
  xref?: string
  tag: string
  /** Set when the whole value is a pointer to another record, without the surrounding `@`. */
  pointer?: string
  /** Raw text value. `@@` escapes are left for the caller to decode. */
  value?: string
}

export type ParseLineResult =
  { ok: true; line: GedcomLine } | { ok: false; lineNumber: number; error: string }

const MAX_LEVEL = 99

// level, optional xref, tag, then an optional value after exactly one space.
const LINE_PATTERN = /^(\d+) +(?:@([^@#\s][^@\s]*)@ +)?([A-Za-z0-9_]+)(?: (.*))?$/
const POINTER_PATTERN = /^@([^@#\s][^@\s]*)@$/

export function parseLine(text: string, lineNumber: number): ParseLineResult {
  const trimmed = text.replace(/\r$/, '').trimStart()
  if (trimmed.trim() === '') {
    return { ok: false, lineNumber, error: 'Empty line' }
  }

  const match = LINE_PATTERN.exec(trimmed)
  if (!match) {
    return { ok: false, lineNumber, error: 'Not a valid GEDCOM line' }
  }

  const [, levelText = '', xref, tag = '', rawValue] = match
  const level = Number.parseInt(levelText, 10)
  if (level > MAX_LEVEL) {
    return { ok: false, lineNumber, error: `Level ${level} is deeper than ${MAX_LEVEL}` }
  }

  const line: GedcomLine = { lineNumber, level, tag }
  if (xref !== undefined) line.xref = xref

  if (rawValue !== undefined && rawValue !== '') {
    const pointer = POINTER_PATTERN.exec(rawValue)
    if (pointer?.[1] !== undefined) {
      line.pointer = pointer[1]
    } else {
      line.value = rawValue
    }
  }

  return { ok: true, line }
}
