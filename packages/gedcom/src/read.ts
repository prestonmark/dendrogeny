import { parseLine } from './line.ts'

/**
 * Reads the bytes of a GEDCOM 5.5.1 or 7.0 file into a tree of records.
 *
 * It is lenient, because files in the wild bend the standard: it reports problems and keeps
 * reading wherever it can. Problems carry a code and a line number, never text from the file,
 * so they are safe to log and show.
 */

export type GedcomVersion = '5.5.1' | '7.0'
export type GedcomEncoding = 'UTF-8' | 'UTF-16LE' | 'UTF-16BE' | 'ASCII' | 'WINDOWS-1252'

/** One line of the file with the lines nested under it. Values are complete and unescaped. */
export interface GedcomNode {
  lineNumber: number
  tag: string
  /** Cross-reference identifier of a record, without the surrounding `@`. */
  xref?: string
  /** Set when the value is a pointer to another record, without the surrounding `@`. */
  pointer?: string
  /** Text value, with `CONT` and `CONC` lines joined and `@@` escapes decoded. */
  value?: string
  children: GedcomNode[]
}

export const GEDCOM_PROBLEM_CODES = [
  'unknown-encoding',
  'invalid-utf-8',
  'unknown-version',
  'content-before-head',
  'invalid-line',
  'level-skipped',
  'misplaced-continuation',
  'conc-in-gedcom-7',
  'duplicate-xref',
  'unresolved-pointer',
  'missing-trailer',
  'content-after-trailer',
] as const

export type GedcomProblemCode = (typeof GEDCOM_PROBLEM_CODES)[number]

export interface GedcomProblem {
  code: GedcomProblemCode
  lineNumber?: number
}

export interface GedcomFile {
  version: GedcomVersion
  encoding: GedcomEncoding
  head: GedcomNode
  /** Level-0 records in file order, without HEAD and TRLR. */
  records: GedcomNode[]
  problems: GedcomProblem[]
}

export type ReadGedcomError =
  'empty-file' | 'not-gedcom' | 'unsupported-encoding' | 'archive-not-supported'

export type ReadGedcomResult =
  { ok: true; file: GedcomFile } | { ok: false; error: ReadGedcomError }

// The header is near the start; this is far more than any real header needs.
const HEAD_SCAN_BYTES = 64 * 1024
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04]

export function readGedcom(bytes: Uint8Array): ReadGedcomResult {
  if (startsWith(bytes, ZIP_SIGNATURE)) return { ok: false, error: 'archive-not-supported' }

  const problems: GedcomProblem[] = []
  const decoded = decode(bytes, problems)
  if (!decoded.ok) return decoded
  const { text, encoding } = decoded

  if (text.trim() === '') return { ok: false, error: 'empty-file' }

  const declared = scanHead(text.slice(0, HEAD_SCAN_BYTES)).version
  const version = normaliseVersion(declared)
  if (version === undefined) problems.push({ code: 'unknown-version' })

  const parsed = parseRecords(text, version ?? '5.5.1', problems)
  if (!parsed) return { ok: false, error: 'not-gedcom' }

  return {
    ok: true,
    file: {
      version: version ?? '5.5.1',
      encoding,
      head: parsed.head,
      records: parsed.records,
      problems,
    },
  }
}

// --- Character encoding ---

type Decoded =
  { ok: true; text: string; encoding: GedcomEncoding } | { ok: false; error: ReadGedcomError }

function decode(bytes: Uint8Array, problems: GedcomProblem[]): Decoded {
  // A byte-order mark is more reliable than the declared character set. TextDecoder drops it.
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return decodeUtf8(bytes, problems)
  if (startsWith(bytes, [0xff, 0xfe])) {
    return { ok: true, text: new TextDecoder('utf-16le').decode(bytes), encoding: 'UTF-16LE' }
  }
  if (startsWith(bytes, [0xfe, 0xff])) {
    return { ok: true, text: new TextDecoder('utf-16be').decode(bytes), encoding: 'UTF-16BE' }
  }

  // Without a mark, read the header as single bytes to find the declared character set.
  const head = scanHead(windows1252(bytes.subarray(0, HEAD_SCAN_BYTES)))
  if (normaliseVersion(head.version) === '7.0') return decodeUtf8(bytes, problems)

  switch (head.charset?.trim().toUpperCase()) {
    case 'UTF-8':
    case 'UTF8':
      return decodeUtf8(bytes, problems)
    case 'ANSI':
      return { ok: true, text: windows1252(bytes), encoding: 'WINDOWS-1252' }
    case 'ASCII':
      // Windows-1252 is a superset of ASCII, so stray high bytes still come out readable.
      return { ok: true, text: windows1252(bytes), encoding: 'ASCII' }
    case 'ANSEL':
      return { ok: false, error: 'unsupported-encoding' }
    default:
      problems.push({ code: 'unknown-encoding' })
      return decodeUtf8(bytes, problems)
  }
}

/** UTF-8, falling back to Windows-1252 for files that claim UTF-8 but aren't. */
function decodeUtf8(bytes: Uint8Array, problems: GedcomProblem[]): Decoded {
  try {
    return {
      ok: true,
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      encoding: 'UTF-8',
    }
  } catch {
    problems.push({ code: 'invalid-utf-8' })
    return { ok: true, text: windows1252(bytes), encoding: 'WINDOWS-1252' }
  }
}

function windows1252(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252').decode(bytes)
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte)
}

// --- Header ---

const HEAD_LINE = /^\s*(\d+)\s+(\S+)(?:\s(.*))?$/

/** Finds HEAD.CHAR and HEAD.GEDC.VERS without building the whole tree. */
function scanHead(text: string): { charset?: string; version?: string } {
  const found: { charset?: string; version?: string } = {}
  let inHead = false
  let inGedc = false
  for (const line of text.split(/\r\n|\r|\n/)) {
    const match = HEAD_LINE.exec(line)
    if (!match) continue
    const [, level, tag, value] = match
    if (level === '0') {
      if (inHead) break
      inHead = tag === 'HEAD'
    } else if (inHead && level === '1') {
      inGedc = tag === 'GEDC'
      if (tag === 'CHAR') found.charset = value
    } else if (inHead && inGedc && level === '2' && tag === 'VERS') {
      found.version = value
    }
  }
  return found
}

function normaliseVersion(declared: string | undefined): GedcomVersion | undefined {
  const version = declared?.trim()
  if (version === undefined) return undefined
  if (/^5\.5(\.[15])?$/.test(version)) return '5.5.1'
  if (/^7(\.0(\.\d+)*)?$/.test(version)) return '7.0'
  return undefined
}

// --- Records ---

function parseRecords(
  text: string,
  version: GedcomVersion,
  problems: GedcomProblem[],
): { head: GedcomNode; records: GedcomNode[] } | undefined {
  const records: GedcomNode[] = []
  const seenXrefs = new Set<string>()
  // Checked once every record is known, because pointers can refer to later records.
  const pointers: { pointer: string; lineNumber: number }[] = []
  // open[level] is the most recent line at that level that later lines can nest under.
  const open: GedcomNode[] = []
  let head: GedcomNode | undefined
  let trailerSeen = false
  let reportedBeforeHead = false
  let reportedAfterTrailer = false

  const lines = text.split(/\r\n|\r|\n/)
  for (let index = 0; index < lines.length; index++) {
    const lineText = lines[index] ?? ''
    const lineNumber = index + 1
    if (lineText.trim() === '') continue

    if (trailerSeen) {
      if (!reportedAfterTrailer) problems.push({ code: 'content-after-trailer', lineNumber })
      reportedAfterTrailer = true
      continue
    }

    const parsed = parseLine(lineText, lineNumber)

    if (head === undefined) {
      if (parsed.ok && parsed.line.level === 0 && parsed.line.tag === 'HEAD') {
        head = { lineNumber, tag: 'HEAD', children: [] }
        open[0] = head
      } else {
        if (!reportedBeforeHead) problems.push({ code: 'content-before-head', lineNumber })
        reportedBeforeHead = true
      }
      continue
    }

    if (!parsed.ok) {
      problems.push({ code: 'invalid-line', lineNumber })
      continue
    }

    const { line } = parsed
    let level = line.level
    if (level > open.length) {
      problems.push({ code: 'level-skipped', lineNumber })
      level = open.length
    }

    if (line.tag === 'CONT' || line.tag === 'CONC') {
      const parent = level > 0 ? open[level - 1] : undefined
      if (parent === undefined) {
        problems.push({ code: 'misplaced-continuation', lineNumber })
        continue
      }
      if (line.tag === 'CONC' && version === '7.0') {
        problems.push({ code: 'conc-in-gedcom-7', lineNumber })
      }
      // A continuation that happens to look like a pointer is still text.
      const raw = line.value ?? (line.pointer === undefined ? '' : `@${line.pointer}@`)
      const separator = line.tag === 'CONT' ? '\n' : ''
      parent.value = (parent.value ?? '') + separator + unescape(raw, version)
      open.length = level
      continue
    }

    const node: GedcomNode = { lineNumber, tag: line.tag, children: [] }
    if (line.xref !== undefined) node.xref = line.xref
    if (line.pointer !== undefined) {
      node.pointer = line.pointer
      if (line.pointer !== 'VOID') pointers.push({ pointer: line.pointer, lineNumber })
    }
    if (line.value !== undefined) node.value = unescape(line.value, version)

    if (level === 0) {
      open.length = 0
      if (line.tag === 'TRLR') {
        trailerSeen = true
        continue
      }
      if (node.xref !== undefined) {
        if (seenXrefs.has(node.xref)) problems.push({ code: 'duplicate-xref', lineNumber })
        seenXrefs.add(node.xref)
      }
      records.push(node)
    } else {
      open[level - 1]?.children.push(node)
    }
    open.length = level
    open[level] = node
  }

  if (head === undefined) return undefined
  if (!trailerSeen) problems.push({ code: 'missing-trailer' })
  for (const { pointer, lineNumber } of pointers) {
    if (!seenXrefs.has(pointer)) problems.push({ code: 'unresolved-pointer', lineNumber })
  }
  return { head, records }
}

/** GEDCOM 5.5.1 doubles every `@` in text; GEDCOM 7 only doubles a leading one. */
function unescape(value: string, version: GedcomVersion): string {
  if (version === '7.0') return value.startsWith('@@') ? value.slice(1) : value
  return value.replaceAll('@@', '@')
}
