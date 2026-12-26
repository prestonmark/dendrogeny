import type {
  GedcomEncoding,
  GedcomNode,
  GedcomProblemCode,
  GedcomVersion,
  ReadGedcomError,
  ReadGedcomResult,
} from './read.ts'

/**
 * A summary of a GEDCOM file that is safe to share: counts, tag names, line numbers and the
 * exporting program, but nothing about the people in it. The owner runs it on a real file and
 * can paste the result into an issue (ADR 0005).
 */

export interface GedcomProgram {
  /** The approved system ID from HEAD.SOUR, such as a product code. */
  id?: string
  name?: string
  version?: string
}

export interface ExtensionTagCount {
  /** Tags from the record down, such as `FAM.CHIL._FREL`. */
  path: string
  count: number
}

export interface ProblemCount {
  code: GedcomProblemCode
  count: number
  /** The first few line numbers, in file order. */
  lineNumbers: number[]
}

export type GedcomSummary =
  | {
      readable: true
      version: GedcomVersion
      encoding: GedcomEncoding
      program?: GedcomProgram
      records: Record<string, number>
      tags: Record<string, number>
      extensionTags: ExtensionTagCount[]
      problems: ProblemCount[]
    }
  | { readable: false; error: ReadGedcomError }

const LINE_NUMBERS_SHOWN = 5
// A program name or version longer than this is not a program name; don't show it.
const MAX_PROGRAM_TEXT = 80

export function summariseGedcom(result: ReadGedcomResult): GedcomSummary {
  if (!result.ok) return { readable: false, error: result.error }
  const { file } = result

  const records: Record<string, number> = {}
  const tags: Record<string, number> = {}
  const extensions = new Map<string, number>()

  // Depth-first without recursion, so a deeply nested file can't overflow the stack.
  const pending: { node: GedcomNode; path: string }[] = file.records
    .map((node) => ({ node, path: node.tag }))
    .reverse()
  for (const record of file.records) increment(records, record.tag)
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { node, path } = item
    increment(tags, node.tag)
    if (node.tag.startsWith('_')) extensions.set(path, (extensions.get(path) ?? 0) + 1)
    for (let index = node.children.length - 1; index >= 0; index--) {
      const next = node.children[index]
      if (next) pending.push({ node: next, path: `${path}.${next.tag}` })
    }
  }

  const problems = new Map<GedcomProblemCode, ProblemCount>()
  for (const problem of file.problems) {
    const entry = problems.get(problem.code) ?? { code: problem.code, count: 0, lineNumbers: [] }
    entry.count++
    if (problem.lineNumber !== undefined && entry.lineNumbers.length < LINE_NUMBERS_SHOWN) {
      entry.lineNumbers.push(problem.lineNumber)
    }
    problems.set(problem.code, entry)
  }

  const summary: GedcomSummary = {
    readable: true,
    version: file.version,
    encoding: file.encoding,
    records,
    tags,
    extensionTags: [...extensions]
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count || compare(a.path, b.path)),
    problems: [...problems.values()].sort((a, b) => b.count - a.count || compare(a.code, b.code)),
  }
  const program = programOf(file.head)
  if (program) summary.program = program
  return summary
}

function programOf(head: GedcomNode): GedcomProgram | undefined {
  const source = head.children.find((node) => node.tag === 'SOUR')
  if (!source) return undefined
  const program: GedcomProgram = {}
  const id = shortText(source.value)
  const name = shortText(source.children.find((node) => node.tag === 'NAME')?.value)
  const version = shortText(source.children.find((node) => node.tag === 'VERS')?.value)
  if (id !== undefined) program.id = id
  if (name !== undefined) program.name = name
  if (version !== undefined) program.version = version
  return Object.keys(program).length > 0 ? program : undefined
}

function shortText(value: string | undefined): string | undefined {
  const text = value?.trim()
  return text && text.length <= MAX_PROGRAM_TEXT && !text.includes('\n') ? text : undefined
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1
}

/** Plain character order, so the report reads the same on every machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// --- Text ---

const ERROR_MESSAGES: Record<ReadGedcomError, string> = {
  'empty-file': 'The file is empty.',
  'not-gedcom': "This file doesn't look like a GEDCOM file: it has no HEAD record.",
  'unsupported-encoding':
    "This file uses the old ANSEL character set, which isn't supported. " +
    'Export it again from your genealogy program as UTF-8.',
  'archive-not-supported':
    'This file is a zip archive, such as GEDZIP. Extract the .ged file from it and report on that.',
}

const PROBLEM_MEANINGS: Record<GedcomProblemCode, string> = {
  'unknown-encoding': 'no recognised character set in the header, so the file was read as UTF-8',
  'invalid-utf-8': "the file says it is UTF-8 but isn't, so it was read as Windows-1252",
  'unknown-version': 'no recognised GEDCOM version in the header, so the file was read as 5.5.1',
  'content-before-head': 'lines before the header, which were skipped',
  'invalid-line': "a line that isn't valid GEDCOM, which was skipped",
  'level-skipped': 'a line more than one level deeper than the line above it',
  'misplaced-continuation': 'a continuation line with nothing to continue, which was skipped',
  'conc-in-gedcom-7': 'a CONC line, which GEDCOM 7 no longer allows',
  'duplicate-xref': 'a record ID used by more than one record',
  'unresolved-pointer': "a link to a record that isn't in the file",
  'missing-trailer': 'no TRLR line at the end, so the file may be cut short',
  'content-after-trailer': 'lines after the end of the file (TRLR), which were skipped',
}

/** What a reader's problem code means, as for warnings (importWarningMeaning). */
export function gedcomProblemMeaning(code: string): string | undefined {
  return Object.hasOwn(PROBLEM_MEANINGS, code)
    ? PROBLEM_MEANINGS[code as GedcomProblemCode]
    : undefined
}

export function formatGedcomReport(summary: GedcomSummary): string {
  const lines = ['GEDCOM report', '']
  if (!summary.readable) {
    lines.push(ERROR_MESSAGES[summary.error])
    return lines.join('\n')
  }

  lines.push(
    'Counts, tag names, line numbers and the exporting program only: nothing about the people in the file.',
    '',
    'File',
    `  GEDCOM version: ${summary.version}`,
    `  Encoding: ${summary.encoding}`,
    `  Exported by: ${describeProgram(summary.program)}`,
    '',
    'Records',
    ...table(byCount(summary.records)),
    '',
    'Tags',
    ...table(byCount(summary.tags)),
    '',
    'Extension tags',
    ...table(summary.extensionTags.map(({ path, count }) => [path, count] as const)),
    '',
    'Problems',
  )

  if (summary.problems.length === 0) {
    lines.push('  None')
  } else {
    const width = Math.max(...summary.problems.map((problem) => problem.code.length))
    for (const problem of summary.problems) {
      const where = describeLines(problem)
      lines.push(`  ${problem.code.padEnd(width)}  ${problem.count}${where ? `  ${where}` : ''}`)
      lines.push(`    ${PROBLEM_MEANINGS[problem.code]}`)
    }
  }
  return lines.join('\n')
}

function describeProgram(program: GedcomProgram | undefined): string {
  if (!program) return 'not recorded'
  const label = [program.name ?? program.id, program.version].filter(Boolean).join(' ')
  return program.name !== undefined && program.id !== undefined ? `${label} (${program.id})` : label
}

function describeLines({ count, lineNumbers }: ProblemCount): string {
  if (lineNumbers.length === 0) return ''
  const more = count > lineNumbers.length ? ' and more' : ''
  return `${lineNumbers.length === 1 && !more ? 'line' : 'lines'} ${lineNumbers.join(', ')}${more}`
}

function byCount(counts: Record<string, number>): (readonly [string, number])[] {
  return Object.entries(counts).sort(([a, x], [b, y]) => y - x || compare(a, b))
}

function table(rows: readonly (readonly [string, number])[]): string[] {
  if (rows.length === 0) return ['  None']
  const width = Math.max(...rows.map(([label]) => label.length))
  return rows.map(([label, count]) => `  ${label.padEnd(width)}  ${count}`)
}
