import {
  LONG_TEXT,
  MEDIUM_TEXT,
  SHORT_TEXT,
  parseDate,
  type Citation,
  type RawGedcom,
  type Source,
} from '@dendrogeny/domain'
import {
  clean,
  gedcomIdOf,
  resolve,
  shorten,
  toRaw,
  warn,
  type Context,
  type Target,
} from './import-context.ts'
import type { GedcomNode } from './read.ts'

/**
 * Sources, citations and notes (ADR 0008). Shared notes are copied into each place that uses
 * them, because the model's notes are plain text. A repository's name is copied into each
 * source that uses it, and the repository record itself is kept raw.
 */

/** Something that can hold notes and citations: a person, family, name or event. */
export interface Annotated {
  notes?: string[]
  citations?: Citation[]
}

/**
 * Reads a NOTE, SNOTE or SOUR line into `target`, and says whether it did. Lines it leaves,
 * such as a citation of `@VOID@`, are for the caller to keep raw.
 */
export function readAnnotation(node: GedcomNode, target: Annotated, context: Context): boolean {
  if (node.tag === 'NOTE' || node.tag === 'SNOTE') {
    const note = readNote(node, context)
    if (note !== undefined) (target.notes ??= []).push(note)
    return true
  }
  if (node.tag === 'SOUR') {
    const citation = readCitation(node, context)
    if (citation === 'keep-raw') return false
    if (citation !== undefined) (target.citations ??= []).push(citation)
    return true
  }
  return false
}

// --- Notes ---

/** The text of a note written in place or linked, or undefined when it has none. */
export function readNote(node: GedcomNode, context: Context): string | undefined {
  if (node.pointer !== undefined) {
    const target = resolve(node, 'NOTE', context)
    return target ? sharedNoteText(target, context) : undefined
  }
  // A note's text is all the model keeps of it.
  for (const child of node.children) warn(context, 'dropped-structure', child)
  const text = clean(node.value)
  return text === undefined ? undefined : shorten(text, LONG_TEXT, node, context)
}

/** Reads a shared note the first time it's used, with warnings against the note's own ID. */
function sharedNoteText({ node }: Target, context: Context): string | undefined {
  const note = node.xref === undefined ? undefined : context.sharedNotes.get(node.xref)
  if (!note) return undefined
  note.copied = true
  if (note.text === undefined) {
    const gedcomId = gedcomIdOf(node)
    // Change stamps are counted when the import decides whether to keep the record.
    for (const child of node.children) {
      if (child.tag !== 'CHAN') warn(context, 'dropped-structure', child, gedcomId)
    }
    const text = clean(node.value)
    const record = context.record
    context.record = gedcomId
    note.text = text === undefined ? null : shorten(text, LONG_TEXT, node, context)
    context.record = record
  }
  return note.text ?? undefined
}

// --- Citations ---

/**
 * A citation, undefined when its source is missing, or `keep-raw` when it cites nothing that
 * could become a source.
 */
function readCitation(node: GedcomNode, context: Context): Citation | 'keep-raw' | undefined {
  if (node.pointer === 'VOID') return 'keep-raw'
  let sourceId: string
  if (node.pointer !== undefined) {
    const id = resolve(node, 'SOUR', context)?.id
    if (id === undefined) return undefined
    sourceId = id
  } else {
    const text = clean(node.value)
    if (text === undefined) return 'keep-raw'
    sourceId = sourceFromText(text, node, context)
  }

  const citation: Citation = { sourceId }
  const texts: string[] = []
  const raw: RawGedcom[] = []
  for (const child of node.children) {
    switch (child.tag) {
      case 'PAGE': {
        const page = clean(child.value)
        if (page !== undefined) citation.page = shorten(page, MEDIUM_TEXT, child, context)
        break
      }
      case 'QUAY': {
        const quality = child.value?.trim() ?? ''
        if (/^[0-3]$/.test(quality)) citation.quality = Number(quality)
        else if (quality) warn(context, 'unrecognised-value', child)
        break
      }
      case 'DATA': {
        const other = readCitationData(child, citation, texts, context)
        if (other.length > 0) raw.push({ tag: 'DATA', children: other })
        break
      }
      case 'TEXT': {
        // A 5.5.1 citation with text instead of a pointer has its transcription here.
        const text = clean(child.value)
        if (text !== undefined) texts.push(text)
        break
      }
      case 'NOTE':
      case 'SNOTE': {
        const note = readNote(child, context)
        if (note !== undefined) (citation.notes ??= []).push(note)
        break
      }
      default:
        raw.push(toRaw(child, context))
    }
  }
  if (texts.length > 0) citation.text = shorten(texts.join('\n'), LONG_TEXT, node, context)
  if (raw.length > 0) citation.raw = raw
  return citation
}

/** Reads DATA.DATE and DATA.TEXT, and returns what else DATA holds, to keep raw. */
function readCitationData(
  data: GedcomNode,
  citation: Citation,
  texts: string[],
  context: Context,
): RawGedcom[] {
  const other: RawGedcom[] = []
  for (const child of data.children) {
    if (child.tag === 'DATE') {
      const phrase = child.children.find((grandchild) => grandchild.tag === 'PHRASE')?.value
      const { date, warning } = parseDate(child.value ?? '', phrase)
      if (warning) warn(context, warning, child)
      citation.date = date
    } else if (child.tag === 'TEXT') {
      const text = clean(child.value)
      if (text !== undefined) texts.push(text)
    } else {
      other.push(toRaw(child, context))
    }
  }
  return other
}

/**
 * GEDCOM 5.5.1 lets a citation describe its source in text instead of pointing to one. The
 * text becomes a new source: its first line is the title, and all of it the source's text
 * when the title doesn't hold it.
 */
function sourceFromText(text: string, node: GedcomNode, context: Context): string {
  const title = (text.split('\n')[0] ?? text).trim().slice(0, SHORT_TEXT)
  const source: Source = { id: context.newId(), title, version: 1 }
  if (title !== text) source.text = shorten(text, LONG_TEXT, node, context)
  context.createdSources.push(source)
  warn(context, 'text-only-citation', node)
  return source.id
}

// --- Sources ---

type SourceField = 'author' | 'publication' | 'abbreviation' | 'text'

const SOURCE_FIELDS: Record<string, [SourceField | 'title', number]> = {
  TITL: ['title', SHORT_TEXT],
  AUTH: ['author', SHORT_TEXT],
  PUBL: ['publication', MEDIUM_TEXT],
  ABBR: ['abbreviation', SHORT_TEXT],
  TEXT: ['text', LONG_TEXT],
}

export function readSource(record: GedcomNode, id: string, context: Context): Source {
  const source: Source = { id, title: '', version: 1 }
  const gedcomId = gedcomIdOf(record)
  if (gedcomId !== undefined) source.gedcomId = gedcomId
  let title: string | undefined
  const notes: string[] = []
  const raw: RawGedcom[] = []

  for (const child of record.children) {
    if (context.uidLines.has(child)) continue // It's the source's ID (#194).
    const field = SOURCE_FIELDS[child.tag]
    if (field) {
      const [key, limit] = field
      const text = clean(child.value)
      if (text === undefined) continue
      const taken = key === 'title' ? title !== undefined : source[key] !== undefined
      if (taken) {
        raw.push(toRaw(child, context))
      } else if (key === 'title') {
        title = shorten(text, limit, child, context)
      } else {
        source[key] = shorten(text, limit, child, context)
      }
    } else if (child.tag === 'REPO') {
      if (!readRepository(child, source, context)) raw.push(toRaw(child, context))
    } else if (child.tag === 'NOTE' || child.tag === 'SNOTE') {
      const note = readNote(child, context)
      if (note !== undefined) notes.push(note)
    } else if (child.tag === 'CHAN') {
      context.droppedChangeStamps++
    } else {
      raw.push(toRaw(child, context))
    }
  }

  if (title === undefined && source.abbreviation === undefined) {
    warn(context, 'untitled-source', record)
  }
  source.title = title ?? source.abbreviation ?? 'Untitled source'
  if (notes.length > 0) source.notes = notes
  if (raw.length > 0) source.raw = raw
  return source
}

/**
 * Copies the first named repository a source points to into it, and says whether the line is
 * dealt with. A second repository, one with no name or one written in place stays raw.
 */
function readRepository(node: GedcomNode, source: Source, context: Context): boolean {
  if (source.repository !== undefined || node.pointer === undefined || node.pointer === 'VOID') {
    return false
  }
  const target = resolve(node, 'REPO', context)
  if (!target) return true // Dropped, with a warning.
  const nameNode = target.node.children.find((child) => child.tag === 'NAME')
  const name = clean(nameNode?.value)
  if (name === undefined || nameNode === undefined) return false

  const repository: NonNullable<Source['repository']> = {
    name: shorten(name, SHORT_TEXT, nameNode, context),
  }
  const gedcomId = gedcomIdOf(target.node)
  if (gedcomId !== undefined) repository.gedcomId = gedcomId
  for (const child of node.children) {
    const callNumber = child.tag === 'CALN' ? clean(child.value) : undefined
    if (callNumber !== undefined && repository.callNumber === undefined) {
      repository.callNumber = shorten(callNumber, SHORT_TEXT, child, context)
      for (const grandchild of child.children) warn(context, 'dropped-structure', grandchild)
    } else {
      warn(context, 'dropped-structure', child)
    }
  }
  source.repository = repository
  return true
}
