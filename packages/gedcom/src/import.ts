import type { Family, Person, RawGedcom, Source } from '@dendrogeny/domain'
import {
  gedcomIdOf,
  newContext,
  toRaw,
  warn,
  type Context,
  type ImportOptions,
  type ImportWarning,
  type TargetKind,
} from './import-context.ts'
import { readPeopleAndFamilies } from './import-people.ts'
import { withoutOwnMedia } from './import-media.ts'
import { buildImportReport, walk, type ImportReport } from './import-report.ts'
import { readSource } from './import-sources.ts'
import type { GedcomFile, GedcomNode } from './read.ts'
import { readUid } from './uid.ts'

/**
 * Turns a GEDCOM file into the data model (ADR 0008): people, families and sources, with
 * everything else kept as raw GEDCOM so export can write it back, and a report of what
 * happened. It only reads: saving is for the import job (Milestone 3).
 */

export {
  IMPORT_WARNING_CODES,
  type ImportOptions,
  type ImportWarning,
  type ImportWarningCode,
} from './import-context.ts'

export interface ImportedTree {
  people: Person[]
  families: Family[]
  /** Source records in file order, then sources made from text-only citations. */
  sources: Source[]
  /**
   * Records the model doesn't hold, in file order and without change stamps: repositories,
   * media, submitters, extension records, and shared notes that nothing imported copied or
   * that something kept raw points to.
   */
  otherRecords: RawGedcom[]
  /** In line order. */
  warnings: ImportWarning[]
  report: ImportReport
}

const KINDS: Record<string, TargetKind> = {
  INDI: 'INDI',
  FAM: 'FAM',
  SOUR: 'SOUR',
  NOTE: 'NOTE',
  SNOTE: 'NOTE',
  REPO: 'REPO',
}

export function importGedcom(file: GedcomFile, options: ImportOptions): ImportedTree {
  const context = newContext(options)
  const records = withoutOwnMedia(file.records, options.ownMedia)

  // Records get their IDs first, so links can point forwards: their own from `_UID` where
  // they have one (#194), otherwise a new one.
  const uidIds = new Set<string>()
  for (const record of records) {
    const kind = KINDS[record.tag] ?? 'OTHER'
    const id =
      kind === 'INDI' || kind === 'FAM' || kind === 'SOUR'
        ? (permanentId(record, uidIds, context) ?? options.newId())
        : undefined
    if (id !== undefined) context.recordIds.set(record, id)
    if (record.xref === undefined || context.targets.has(record.xref)) continue
    context.targets.set(
      record.xref,
      id === undefined ? { kind, node: record } : { kind, node: record, id },
    )
    if (kind === 'NOTE') context.sharedNotes.set(record.xref, { copied: false })
  }

  const { people, families } = readPeopleAndFamilies(records, context)
  const sources: Source[] = []
  for (const record of records) {
    const id = context.recordIds.get(record)
    if (id === undefined || record.tag !== 'SOUR') continue
    context.record = record.xref
    sources.push(readSource(record, id, context))
  }
  context.record = undefined
  sources.push(...context.createdSources)

  const { otherRecords, unusedSharedNotes } = keepOtherRecords(records, context, [
    people,
    families,
    sources,
  ])

  const warnings = context.warnings.sort(
    (a, b) => (a.lineNumber ?? Infinity) - (b.lineNumber ?? Infinity),
  )
  const report = buildImportReport({
    tree: { people, families, sources, otherRecords },
    warnings,
    problems: file.problems,
    unusedSharedNotes,
    restrictedRecords: records.filter((record) => contains(record, 'RESN')).length,
    droppedChangeStamps: context.droppedChangeStamps,
  })
  return { people, families, sources, otherRecords, warnings, report }
}

/**
 * The record's ID from its first `_UID` or `UID` that is a UUID no earlier record took (#194),
 * marking that line used. Other programs' IDs stay raw; malformed and repeated ones stay raw
 * with a warning.
 */
function permanentId(record: GedcomNode, taken: Set<string>, context: Context) {
  let id: string | undefined
  for (const node of record.children) {
    if (node.tag !== '_UID' && node.tag !== 'UID') continue
    const reading = readUid(node.value ?? '')
    if (reading.kind === 'malformed') {
      warn(context, 'malformed-uid', node, gedcomIdOf(record))
    } else if (reading.kind === 'uuid' && id === undefined) {
      if (taken.has(reading.id)) {
        warn(context, 'repeated-uid', node, gedcomIdOf(record))
      } else {
        id = reading.id
        taken.add(id)
        context.uidLines.add(node)
      }
    }
  }
  return id
}

/**
 * Keeps raw every record that isn't a person, family or source. A shared note is kept when
 * nothing copied it, or when something kept raw points to it, so export can write the link.
 */
function keepOtherRecords(
  records: GedcomNode[],
  context: Context,
  imported: unknown[],
): { otherRecords: RawGedcom[]; unusedSharedNotes: number } {
  const kept: { record: GedcomNode; raw?: RawGedcom }[] = []
  for (const record of records) {
    if (context.recordIds.has(record)) continue
    kept.push(
      KINDS[record.tag] === 'NOTE' ? { record } : { record, raw: keepRecord(record, context) },
    )
  }

  const pointers = new Set<string>()
  const collect = (raw: RawGedcom) => {
    if (raw.pointer !== undefined) pointers.add(raw.pointer)
    raw.children.forEach(collect)
  }
  walk(imported, (key, value) => {
    if (key !== 'raw' || !Array.isArray(value)) return true
    ;(value as RawGedcom[]).forEach(collect)
    return false
  })
  for (const { raw } of kept) if (raw) collect(raw)

  let unusedSharedNotes = 0
  const otherRecords: RawGedcom[] = []
  for (const { record, raw } of kept) {
    if (raw) {
      otherRecords.push(raw)
      continue
    }
    const xref = record.xref
    const isTarget = xref !== undefined && context.targets.get(xref)?.node === record
    const copied = isTarget && context.sharedNotes.get(xref)?.copied === true
    const pointedTo = xref !== undefined && pointers.has(xref)
    if (!copied && !pointedTo) unusedSharedNotes++
    if (!copied || pointedTo) {
      otherRecords.push(keepRecord(record, context))
    } else {
      context.droppedChangeStamps += record.children.filter((child) => child.tag === 'CHAN').length
    }
  }
  return { otherRecords, unusedSharedNotes }
}

/** A whole record as raw GEDCOM, without its change stamps, which are counted. */
function keepRecord(record: GedcomNode, context: Context): RawGedcom {
  const children = record.children.filter((child) => child.tag !== 'CHAN')
  context.droppedChangeStamps += record.children.length - children.length
  context.record = record.xref
  const raw = toRaw({ ...record, children }, context)
  context.record = undefined
  return raw
}

function contains(node: GedcomNode, tag: string): boolean {
  const pending = [...node.children]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.tag === tag) return true
    pending.push(...next.children)
  }
  return false
}
