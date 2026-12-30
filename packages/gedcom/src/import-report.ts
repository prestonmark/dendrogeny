import type { RawGedcom } from '@dendrogeny/domain'
import type { ImportWarning, ImportWarningCode } from './import-context.ts'
import type { GedcomProblem, GedcomProblemCode } from './read.ts'

/**
 * What an import did, in counts, tags, codes and line numbers only, so it is safe to show,
 * store and share (ADR 0005). Milestone 3's import job keeps it; `pnpm gedcom-report` prints it.
 */

export interface CodeCount<Code extends string> {
  code: Code
  count: number
  /** The first few line numbers, in file order. */
  lineNumbers: number[]
}

export interface ImportReport {
  counts: { people: number; families: number; sources: number; citations: number; notes: number }
  /** Shared notes that nothing points to. They are kept raw. */
  unusedSharedNotes: number
  /**
   * Records with a restriction (RESN) anywhere in them. The old program may have hidden them;
   * here every member of the tree sees them.
   */
  restrictedRecords: number
  /** `CHAN` change stamps dropped: the old program's edit times, not family data. */
  droppedChangeStamps: number
  /** Structures kept as raw GEDCOM, whole records included, by tag: most first, then by tag. */
  keptRaw: { tag: string; count: number }[]
  warnings: CodeCount<ImportWarningCode>[]
  /** The reader's problems, without links the importer already warned about. */
  problems: CodeCount<GedcomProblemCode>[]
}

export interface ReportInput {
  tree: { people: object[]; families: object[]; sources: object[]; otherRecords: RawGedcom[] }
  warnings: ImportWarning[]
  problems: GedcomProblem[]
  unusedSharedNotes: number
  restrictedRecords: number
  droppedChangeStamps: number
}

const LINE_NUMBERS_SHOWN = 5

export function buildImportReport(input: ReportInput): ImportReport {
  const { tree } = input
  let citations = 0
  let notes = 0
  const keptRaw = new Map<string, number>()
  const keep = (tag: string) => keptRaw.set(tag, (keptRaw.get(tag) ?? 0) + 1)

  walk([tree.people, tree.families, tree.sources], (key, value) => {
    if (!Array.isArray(value)) return true
    if (key === 'citations') citations += value.length
    if (key === 'notes') notes += value.length
    if (key !== 'raw') return true
    for (const raw of value as RawGedcom[]) keep(raw.tag)
    return false
  })
  for (const record of tree.otherRecords) keep(record.tag)

  // A dropped link is one problem: the importer's warning says more than the reader's.
  const dropped = new Set(
    input.warnings.filter((warning) => warning.code === 'dropped-link').map((w) => w.lineNumber),
  )
  const problems = input.problems.filter(
    (problem) => problem.code !== 'unresolved-pointer' || !dropped.has(problem.lineNumber),
  )

  return {
    counts: {
      people: tree.people.length,
      families: tree.families.length,
      sources: tree.sources.length,
      citations,
      notes,
    },
    unusedSharedNotes: input.unusedSharedNotes,
    restrictedRecords: input.restrictedRecords,
    droppedChangeStamps: input.droppedChangeStamps,
    keptRaw: [...keptRaw]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || compare(a.tag, b.tag)),
    warnings: groupByCode(input.warnings),
    problems: groupByCode(problems),
  }
}

/**
 * Visits every property of plain data, depth first. `visit` returns false to skip what is
 * under a property.
 */
export function walk(value: unknown, visit: (key: string, value: unknown) => boolean): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit)
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (visit(key, child)) walk(child, visit)
    }
  }
}

function groupByCode<Code extends string>(
  items: { code: Code; lineNumber?: number | undefined }[],
): CodeCount<Code>[] {
  const groups = new Map<Code, CodeCount<Code>>()
  for (const item of items) {
    const group = groups.get(item.code) ?? { code: item.code, count: 0, lineNumbers: [] }
    group.count++
    if (item.lineNumber !== undefined && group.lineNumbers.length < LINE_NUMBERS_SHOWN) {
      group.lineNumbers.push(item.lineNumber)
    }
    groups.set(item.code, group)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || compare(a.code, b.code))
}

/** Plain character order, so the report reads the same on every machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// --- Text ---

const WARNING_MEANINGS: Record<ImportWarningCode, string> = {
  'unrecognised-date': "a date that couldn't be read, kept as written",
  'impossible-date': "a date that can't exist, such as 30 February, kept as written",
  'unsupported-calendar': "a date in a calendar that isn't supported, kept as written",
  'unrecognised-value': "a value that isn't one GEDCOM allows, which was left out",
  'dropped-link': 'a link to a record that is missing or of the wrong kind, which was dropped',
  'one-sided-link': 'a family link recorded on only one side, which was added to the other',
  'extra-partner': 'a third partner in a family, which was dropped',
  'partner-twice': 'the same person as both partners in a family, kept once',
  'child-is-partner': 'a partner also listed as a child of the same family, dropped as a child',
  'child-twice': 'a child listed twice in a family, kept once',
  'text-shortened': 'text too long to keep in full, which was shortened',
  'untitled-source': 'a source with no title, now called "Untitled source"',
  'text-only-citation': 'a citation with text instead of a source, which became a new source',
  'dropped-structure':
    'details with nowhere to go, such as a citation on a note, which were dropped',
  'malformed-uid': "a permanent ID (_UID) that couldn't be read, kept as written",
  'repeated-uid':
    'a permanent ID (_UID) used by an earlier record, kept as written, so the record got a new ID',
}

/**
 * What a warning code means, in words for the owner, or undefined for a code this version
 * doesn't know. Starts lower case, to follow a count.
 */
export function importWarningMeaning(code: string): string | undefined {
  return Object.hasOwn(WARNING_MEANINGS, code)
    ? WARNING_MEANINGS[code as ImportWarningCode]
    : undefined
}

export function formatImportReport(report: ImportReport): string {
  const { counts } = report
  const lines = [
    'Import',
    '',
    'Counts, tags and line numbers only: nothing about the people in the file.',
    '',
    'Imported',
    ...table([
      ['People', counts.people],
      ['Families', counts.families],
      ['Sources', counts.sources],
      ['Citations', counts.citations],
      ['Notes', counts.notes],
    ]),
    '',
    'Kept as raw GEDCOM, to write back on export',
    ...table(report.keptRaw.map(({ tag, count }) => [tag, count] as const)),
    '',
    'Also',
    ...table([
      ['Restricted records', report.restrictedRecords],
      ['Unused shared notes', report.unusedSharedNotes],
      ['Change stamps dropped', report.droppedChangeStamps],
    ]),
  ]
  if (report.restrictedRecords > 0) {
    lines.push(
      '  Records marked private in the old program (RESN) are not private here:',
      '  every member of the tree will see them.',
    )
  }

  lines.push('', 'Warnings')
  if (report.warnings.length === 0) {
    lines.push('  None')
  } else {
    const width = Math.max(...report.warnings.map((warning) => warning.code.length))
    for (const warning of report.warnings) {
      const where = describeLines(warning)
      lines.push(`  ${warning.code.padEnd(width)}  ${warning.count}${where ? `  ${where}` : ''}`)
      lines.push(`    ${WARNING_MEANINGS[warning.code]}`)
    }
  }
  return lines.join('\n')
}

function describeLines({ count, lineNumbers }: CodeCount<string>): string {
  if (lineNumbers.length === 0) return ''
  const more = count > lineNumbers.length ? ' and more' : ''
  return `${lineNumbers.length === 1 && !more ? 'line' : 'lines'} ${lineNumbers.join(', ')}${more}`
}

function table(rows: readonly (readonly [string, number])[]): string[] {
  if (rows.length === 0) return ['  None']
  const width = Math.max(...rows.map(([label]) => label.length))
  return rows.map(([label, count]) => `  ${label.padEnd(width)}  ${count}`)
}
