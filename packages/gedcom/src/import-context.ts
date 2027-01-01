import { LONG_TEXT, type RawGedcom, type Source } from '@dendrogeny/domain'
import type { GedcomNode } from './read.ts'

/**
 * What the parts of the importer share: warnings, links between records, and helpers for text
 * and raw GEDCOM. Warnings carry a code, the tag, the record's GEDCOM ID and a line number,
 * never text from the file.
 */

export const IMPORT_WARNING_CODES = [
  'unrecognised-date',
  'impossible-date',
  'unsupported-calendar',
  'unrecognised-value',
  'dropped-link',
  'one-sided-link',
  'extra-partner',
  'partner-twice',
  'child-is-partner',
  'child-twice',
  'text-shortened',
  'untitled-source',
  'text-only-citation',
  'dropped-structure',
  'malformed-uid',
  'repeated-uid',
] as const

export type ImportWarningCode = (typeof IMPORT_WARNING_CODES)[number]

export interface ImportWarning {
  code: ImportWarningCode
  tag?: string
  gedcomId?: string
  lineNumber?: number
}

export interface ImportOptions {
  /** Makes a new record ID; the import job passes a random UUID generator. */
  newId: () => string
  /**
   * The IDs of the photos and documents the tree has already, when its own download may be
   * coming back (#244): the file's records of them, and links to them, are left out.
   */
  ownMedia?: ReadonlySet<string>
}

/** What a pointer can point to. Shared notes are `NOTE` records in 5.5.1 and `SNOTE` in 7.0. */
export type TargetKind = 'INDI' | 'FAM' | 'SOUR' | 'NOTE' | 'REPO' | 'OTHER'

export interface Target {
  kind: TargetKind
  node: GedcomNode
  /** The new record ID, for people, families and sources. */
  id?: string
}

export interface SharedNote {
  /** Undefined until first used, then the text, or null when it has none. */
  text?: string | null
  copied: boolean
}

export interface Context {
  newId: () => string
  warnings: ImportWarning[]
  droppedChangeStamps: number
  /** The GEDCOM ID of the record being read, for warnings. */
  record?: string
  /** Record IDs by record, including records whose GEDCOM ID repeats an earlier one. */
  recordIds: Map<GedcomNode, string>
  /** Records by GEDCOM ID; the first wins when an ID repeats. */
  targets: Map<string, Target>
  sharedNotes: Map<string, SharedNote>
  /** Sources made from citations that have text instead of a pointer. */
  createdSources: Source[]
  /** `_UID` and `UID` lines that gave their record its ID, so they aren't kept raw (#194). */
  uidLines: Set<GedcomNode>
}

export function newContext(options: ImportOptions): Context {
  return {
    newId: options.newId,
    warnings: [],
    droppedChangeStamps: 0,
    recordIds: new Map(),
    targets: new Map(),
    sharedNotes: new Map(),
    createdSources: [],
    uidLines: new Set(),
  }
}

/**
 * Finds what a pointer points to, warning when it's missing or of the wrong kind. `@VOID@`,
 * GEDCOM 7's deliberate empty pointer, gives undefined without a warning.
 */
export function resolve(node: GedcomNode, kind: TargetKind, context: Context): Target | undefined {
  if (node.pointer === undefined || node.pointer === 'VOID') return undefined
  const target = context.targets.get(node.pointer)
  if (target?.kind === kind) return target
  warn(context, 'dropped-link', node)
  return undefined
}

export function toRaw(node: GedcomNode, context: Context): RawGedcom {
  const raw: RawGedcom = {
    tag: node.tag,
    children: node.children.map((child) => toRaw(child, context)),
  }
  if (node.xref !== undefined) raw.xref = node.xref
  if (node.pointer !== undefined) raw.pointer = node.pointer
  if (node.value !== undefined) raw.value = shorten(node.value, LONG_TEXT, node, context)
  return raw
}

export function gedcomIdOf(record: GedcomNode): string | undefined {
  return record.xref !== undefined && record.xref.length <= 64 ? record.xref : undefined
}

export function clean(text: string | undefined): string | undefined {
  const trimmed = text?.trim()
  return trimmed ? trimmed : undefined
}

export function shorten(text: string, limit: number, node: GedcomNode, context: Context): string {
  if (text.length <= limit) return text
  warn(context, 'text-shortened', node)
  return text.slice(0, limit)
}

export function warn(
  context: Context,
  code: ImportWarningCode,
  node: GedcomNode,
  gedcomId: string | undefined = context.record,
): void {
  const warning: ImportWarning = { code, tag: node.tag, lineNumber: node.lineNumber }
  if (gedcomId !== undefined) warning.gedcomId = gedcomId
  context.warnings.push(warning)
}
