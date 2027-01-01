import {
  MEDIA_ENDINGS,
  writeDate,
  type Attribute,
  type ChildRelationship,
  type Citation,
  type Family,
  type FamilyEvent,
  type Media,
  type Name,
  type Person,
  type PersonEvent,
  type Place,
  type RawGedcom,
  type Source,
} from '@dendrogeny/domain'
import { walk } from './import-report.ts'
import {
  ATTRIBUTES,
  CUSTOM_ATTRIBUTES,
  FAMILY_CUSTOM_EVENTS,
  FAMILY_EVENTS,
  PERSON_CUSTOM_EVENTS,
  PERSON_EVENTS,
} from './tags.ts'
import { readUid, uidValue } from './uid.ts'

/**
 * Writes a tree as GEDCOM 5.5.1 in UTF-8, for other genealogy programs and as a backup.
 * Records keep the GEDCOM IDs they were imported with where they can, raw GEDCOM goes back
 * where it came from, links are written from both sides, and each person, family, source, photo
 * and document carries its own ID as `_UID` (#194). Photos and documents are named, but their
 * files aren't in the file (ADR 0015).
 */

export interface TreeToWrite {
  people: Person[]
  families: Family[]
  sources: Source[]
  /** Records kept whole by the import, such as repositories, media and submitters. */
  otherRecords?: RawGedcom[]
  /** The tree's own photos and documents (#244). */
  media?: Media[]
}

/** One GEDCOM line before it is split to fit, and the lines under it. */
interface Structure {
  tag: string
  xref?: string | undefined
  pointer?: string | undefined
  value?: string | undefined
  children?: Structure[]
}

export function writeGedcom(tree: TreeToWrite): Uint8Array {
  const writer = new Writer(tree)
  const lines: string[] = []
  for (const record of writer.records()) addLines(record, 0, lines)
  return new TextEncoder().encode(lines.join('\n') + '\n')
}

// --- Lines ---

/** GEDCOM 5.5.1 allows 255 characters a line. Counting bytes keeps within every reading. */
const MAX_LINE_BYTES = 255

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Date values hold calendar escapes such as `@#DJULIAN@`, which must not be doubled.
const CALENDAR_ESCAPE = /@#D[^@]*@/g

/**
 * The lines for one structure, without the structures under it: line breaks become `CONT`,
 * and lines too long for GEDCOM continue with `CONC`, split between two letters that aren't
 * spaces, so programs that trim values don't lose a space.
 */
export function gedcomLines(
  level: number,
  node: { tag: string; xref?: string; pointer?: string; value?: string },
): string[] {
  const head = [String(level), node.xref === undefined ? '' : `@${node.xref}@`, node.tag]
    .filter(Boolean)
    .join(' ')
  if (node.pointer !== undefined) return [`${head} @${node.pointer}@`]
  if (!node.value) return [head]

  const lines: string[] = []
  node.value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((segment, index) => {
      const first = index === 0 ? head : `${level + 1} CONT`
      const concatenate = `${level + 1} CONC`
      const chunks = split(units(segment), first, concatenate)
      if (chunks.length === 0) lines.push(first)
      chunks.forEach((chunk, at) => lines.push(`${at === 0 ? first : concatenate} ${chunk}`))
    })
  return lines
}

/** Escaped letters, and calendar escapes kept whole. */
function units(text: string): string[] {
  const result: string[] = []
  const letters = (part: string) => {
    for (const { segment } of graphemes.segment(part)) result.push(segment.replaceAll('@', '@@'))
  }
  let last = 0
  for (const match of text.matchAll(CALENDAR_ESCAPE)) {
    letters(text.slice(last, match.index))
    result.push(match[0])
    last = match.index + match[0].length
  }
  letters(text.slice(last))
  return result
}

function split(letters: string[], first: string, concatenate: string): string[] {
  const chunks: string[] = []
  const isSpace = (index: number) => /\s/.test(letters[index] ?? '')
  let start = 0
  while (start < letters.length) {
    const prefix = chunks.length === 0 ? first : concatenate
    const budget = MAX_LINE_BYTES - utf8Length(prefix) - 1
    let end = start
    let size = 0
    while (end < letters.length && size + utf8Length(letters[end] ?? '') <= budget) {
      size += utf8Length(letters[end] ?? '')
      end++
    }
    if (end === start) end = start + 1 // A letter too long for any line goes on its own.
    if (end < letters.length) {
      for (let at = end; at > start; at--) {
        if (!isSpace(at - 1) && !isSpace(at)) {
          end = at
          break
        }
      }
    }
    chunks.push(letters.slice(start, end).join(''))
    start = end
  }
  return chunks
}

function utf8Length(text: string): number {
  let length = 0
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    length += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return length
}

function addLines(node: Structure, level: number, lines: string[]): void {
  const line: { tag: string; xref?: string; pointer?: string; value?: string } = { tag: node.tag }
  if (node.xref !== undefined) line.xref = node.xref
  if (node.pointer !== undefined) line.pointer = node.pointer
  if (node.value !== undefined) line.value = node.value
  lines.push(...gedcomLines(level, line))
  for (const child of node.children ?? []) addLines(child, level + 1, lines)
}

// --- Tags ---

function reverse<T extends string>(table: Record<string, T>): Map<T, string> {
  const result = new Map<T, string>()
  for (const [tag, meaning] of Object.entries(table))
    if (!result.has(meaning)) result.set(meaning, tag)
  return result
}

const PERSON_EVENT_TAGS = reverse(PERSON_EVENTS)
const PERSON_CUSTOM_EVENT_TAGS = reverse(PERSON_CUSTOM_EVENTS)
const FAMILY_EVENT_TAGS = reverse(FAMILY_EVENTS)
const FAMILY_CUSTOM_EVENT_TAGS = reverse(FAMILY_CUSTOM_EVENTS)
const ATTRIBUTE_TAGS = reverse(ATTRIBUTES)
const CUSTOM_ATTRIBUTE_TAGS = reverse(CUSTOM_ATTRIBUTES)

const SEX_LETTERS: Record<Person['sex'], string> = {
  male: 'M',
  female: 'F',
  other: 'X',
  unknown: 'U',
}

/** `_FREL` and `_MREL` values. Gramps reads Birth, Adopted, Step and Foster, and ignores the rest. */
const PARENT_RELATIONSHIP_WORDS: Record<ChildRelationship, string> = {
  birth: 'Birth',
  adopted: 'Adopted',
  step: 'Step',
  foster: 'Foster',
  other: 'Other',
  unknown: 'Unknown',
}

/** GEDCOM 5.5.1 allows `@`, a letter or digit, up to 20 characters, and `@`. */
const VALID_ID = /^[A-Za-z0-9][A-Za-z0-9_]{0,19}$/

const RECORD_PREFIXES: Record<string, string> = {
  INDI: 'I',
  FAM: 'F',
  SOUR: 'S',
  REPO: 'R',
  OBJE: 'M',
  SUBM: 'U',
  NOTE: 'N',
  SNOTE: 'N',
}

// --- Records ---

type EventLike = PersonEvent | FamilyEvent | Attribute

class Writer {
  private readonly tree: Required<TreeToWrite>
  private readonly ids = new Map<string, string>()
  private readonly otherIds: (string | undefined)[] = []
  /** Old GEDCOM IDs that changed, and what they changed to. */
  private readonly renamed = new Map<string, string>()
  private readonly taken = new Set<string>()
  private readonly counters = new Map<string, number>()
  private readonly sexes = new Map<string, Person['sex']>()
  private readonly childLinks = new Map<string, Structure[]>()
  private readonly partnerLinks = new Map<string, Structure[]>()
  private readonly repositoryRecords = new Map<string, string>()
  private readonly madeRepositories = new Map<string, string>()

  constructor(tree: TreeToWrite) {
    this.tree = { ...tree, otherRecords: tree.otherRecords ?? [], media: tree.media ?? [] }
    this.assignIds()
    for (const person of this.tree.people) this.sexes.set(person.id, person.sex)
    this.tree.otherRecords.forEach((record, index) => {
      const id = this.otherIds[index]
      if (record.tag === 'REPO' && record.xref !== undefined && id !== undefined) {
        if (!this.repositoryRecords.has(record.xref)) this.repositoryRecords.set(record.xref, id)
      }
    })
  }

  /** Every record in file order, from the header to the trailer. */
  *records(): Generator<Structure> {
    const submitterIndex = this.tree.otherRecords.findIndex((record) => record.tag === 'SUBM')
    const submitter = this.otherIds[submitterIndex] ?? this.newId('U')
    yield {
      tag: 'HEAD',
      children: [
        { tag: 'SOUR', value: 'DENDROGENY', children: [{ tag: 'NAME', value: 'Dendrogeny' }] },
        {
          tag: 'GEDC',
          children: [
            { tag: 'VERS', value: '5.5.1' },
            { tag: 'FORM', value: 'LINEAGE-LINKED' },
          ],
        },
        { tag: 'CHAR', value: 'UTF-8' },
        { tag: 'SUBM', pointer: submitter },
      ],
    }

    // Families first, so people can link back to them.
    const families = this.tree.families.map((family) => this.family(family))
    for (const person of this.tree.people) yield this.person(person)
    yield* families
    for (const source of this.tree.sources) yield this.source(source)
    for (const media of this.tree.media) yield this.media(media)
    for (const [index, record] of this.tree.otherRecords.entries()) {
      yield { ...this.raw(record), xref: this.otherIds[index] }
    }
    for (const [name, id] of this.madeRepositories) {
      yield { tag: 'REPO', xref: id, children: [{ tag: 'NAME', value: name }] }
    }
    if (submitterIndex === -1) {
      yield { tag: 'SUBM', xref: submitter, children: [{ tag: 'NAME', value: 'Unknown' }] }
    }
    yield { tag: 'TRLR' }
  }

  // --- IDs ---

  /** Keeps each record's GEDCOM ID where it's allowed and free, then fills in the rest. */
  private assignIds(): void {
    const wanted: { key: string; prefix: string; gedcomId: string | undefined }[] = [
      ...this.tree.people.map((r) => ({ key: r.id, prefix: 'I', gedcomId: r.gedcomId })),
      ...this.tree.families.map((r) => ({ key: r.id, prefix: 'F', gedcomId: r.gedcomId })),
      ...this.tree.sources.map((r) => ({ key: r.id, prefix: 'S', gedcomId: r.gedcomId })),
      ...this.tree.otherRecords.map((r, index) => ({
        key: `other ${String(index)}`,
        prefix: RECORD_PREFIXES[r.tag] ?? 'X',
        gedcomId: r.xref,
      })),
      ...this.tree.media.map((r) => ({ key: r.id, prefix: 'M', gedcomId: undefined })),
    ]
    const kept = new Set<string>()
    for (const item of wanted) {
      const { gedcomId } = item
      if (gedcomId === undefined || !VALID_ID.test(gedcomId) || kept.has(gedcomId)) continue
      kept.add(gedcomId)
      this.taken.add(gedcomId)
      this.ids.set(item.key, gedcomId)
    }
    // A link kept raw may lead to no record, and must not come to lead to one given a new ID.
    const { people, families, sources, otherRecords } = this.tree
    addPointers([people, families, sources, otherRecords], this.taken)
    for (const item of wanted) {
      if (this.ids.has(item.key)) continue
      if (item.key.startsWith('other ') && item.gedcomId === undefined) continue
      const id = this.newId(item.prefix)
      this.ids.set(item.key, id)
      const { gedcomId } = item
      if (gedcomId !== undefined && !kept.has(gedcomId) && !this.renamed.has(gedcomId)) {
        this.renamed.set(gedcomId, id)
      }
    }
    this.tree.otherRecords.forEach((_, index) => {
      this.otherIds[index] = this.ids.get(`other ${String(index)}`)
    })
  }

  private newId(prefix: string): string {
    let next = this.counters.get(prefix) ?? 1
    while (this.taken.has(`${prefix}${String(next)}`)) next++
    const id = `${prefix}${String(next)}`
    this.counters.set(prefix, next + 1)
    this.taken.add(id)
    return id
  }

  private link(gedcomId: string): string {
    return this.renamed.get(gedcomId) ?? gedcomId
  }

  // --- People ---

  private person(person: Person): Structure {
    const children: Structure[] = [
      ...person.names.map((name) => this.name(name)),
      { tag: 'SEX', value: SEX_LETTERS[person.sex] },
      ...(person.events ?? []).map((event) =>
        this.event(event, PERSON_EVENT_TAGS, PERSON_CUSTOM_EVENT_TAGS),
      ),
      ...(person.attributes ?? []).map((attribute) => this.attribute(attribute)),
      ...(this.childLinks.get(person.id) ?? []),
      ...(this.partnerLinks.get(person.id) ?? []),
      ...this.identified(person),
    ]
    return { tag: 'INDI', xref: this.ids.get(person.id), children }
  }

  private name(name: Name): Structure {
    const given = [name.prefix, name.given].filter(Boolean).join(' ')
    const surname = [name.surnamePrefix, name.surname].filter(Boolean).join(' ')
    const parts: [string, string | undefined][] = [
      ['TYPE', name.type],
      ['NPFX', name.prefix],
      ['GIVN', name.given],
      ['NICK', name.nickname],
      ['SPFX', name.surnamePrefix],
      ['SURN', name.surname],
      ['NSFX', name.suffix],
    ]
    return {
      tag: 'NAME',
      value: [given, `/${surname}/`, name.suffix].filter(Boolean).join(' '),
      children: [
        ...parts.flatMap(([tag, value]) => (value ? [{ tag, value }] : [])),
        ...this.annotations(name),
      ],
    }
  }

  // --- Events and attributes ---

  private event(
    event: PersonEvent | FamilyEvent,
    standard: Map<string, string>,
    custom: Map<string, string>,
  ): Structure {
    const tag =
      event.type === 'custom'
        ? (custom.get(event.label ?? '') ?? 'EVEN')
        : (standard.get(event.type) ?? 'EVEN')
    const children: Structure[] = []
    let value: string | undefined
    if (tag === 'EVEN') {
      value = event.description
      children.push({ tag: 'TYPE', value: event.label ?? 'Event' })
    } else {
      // `Y` says an event happened when nothing else says when or where.
      if (event.date === undefined && event.place === undefined) value = 'Y'
      if (event.description) children.push({ tag: 'TYPE', value: event.description })
    }
    return { tag, value, children: [...children, ...this.details(event)] }
  }

  private attribute(attribute: Attribute): Structure {
    const tag =
      attribute.type === 'custom'
        ? (CUSTOM_ATTRIBUTE_TAGS.get(attribute.label ?? '') ?? 'FACT')
        : (ATTRIBUTE_TAGS.get(attribute.type) ?? 'FACT')
    const children: Structure[] = []
    // A custom fact's TYPE is its label, so its description has nowhere to go.
    if (tag === 'FACT') children.push({ tag: 'TYPE', value: attribute.label ?? 'Fact' })
    else if (attribute.description) children.push({ tag: 'TYPE', value: attribute.description })
    return { tag, value: attribute.value, children: [...children, ...this.details(attribute)] }
  }

  private details(event: EventLike): Structure[] {
    const details: Structure[] = []
    if (event.date) details.push({ tag: 'DATE', value: writeDate(event.date, '5.5.1').value })
    if (event.place) details.push(place('PLAC', event.place))
    if (event.age) details.push({ tag: 'AGE', value: event.age })
    if (event.cause) details.push({ tag: 'CAUS', value: event.cause })
    return [...details, ...this.annotations(event)]
  }

  // --- Families ---

  private family(family: Family): Structure {
    const xref = this.ids.get(family.id)
    const [husband, wife] = this.roles(family)
    const children: Structure[] = []
    if (husband !== undefined) children.push({ tag: 'HUSB', pointer: this.ids.get(husband) })
    if (wife !== undefined) children.push({ tag: 'WIFE', pointer: this.ids.get(wife) })
    for (const partner of [husband, wife]) {
      if (partner !== undefined && xref !== undefined) {
        this.addLink(this.partnerLinks, partner, { tag: 'FAMS', pointer: xref })
      }
    }
    children.push(
      ...(family.events ?? []).map((event) =>
        this.event(event, FAMILY_EVENT_TAGS, FAMILY_CUSTOM_EVENT_TAGS),
      ),
    )

    for (const child of family.children) {
      const personXref = this.ids.get(child.personId)
      if (personXref === undefined || xref === undefined) continue
      const relationship = (partner: string | undefined) =>
        partner === undefined ? undefined : (child.relationships?.[partner] ?? 'birth')
      const father = relationship(husband)
      const mother = relationship(wife)
      const both = [father, mother].filter((value) => value !== undefined)
      const parents: Structure[] = []
      if (both.some((value) => value !== 'birth')) {
        if (father) parents.push({ tag: '_FREL', value: PARENT_RELATIONSHIP_WORDS[father] })
        if (mother) parents.push({ tag: '_MREL', value: PARENT_RELATIONSHIP_WORDS[mother] })
      }
      children.push({ tag: 'CHIL', pointer: personXref, children: parents })

      // PEDI covers every partner, so it is written only when they share a relationship.
      // Gramps reads adopted, foster and step, and any other value as unknown.
      const [shared] = both
      const pedigree =
        shared !== 'birth' && both.every((value) => value === shared) ? shared : undefined
      this.addLink(this.childLinks, child.personId, {
        tag: 'FAMC',
        pointer: xref,
        children: pedigree ? [{ tag: 'PEDI', value: pedigree }] : [],
      })
    }
    children.push(...this.identified(family))
    return { tag: 'FAM', xref, children }
  }

  /** A man in HUSB and a woman in WIFE where that's possible, otherwise in order. */
  private roles(family: Family): [string | undefined, string | undefined] {
    const [first, second] = family.partners.filter((id) => this.ids.has(id))
    const sex = (id: string | undefined) => (id === undefined ? undefined : this.sexes.get(id))
    if (first === undefined) return [undefined, undefined]
    if (second === undefined)
      return sex(first) === 'female' ? [undefined, first] : [first, undefined]
    const swap =
      (sex(second) === 'male' && sex(first) !== 'male') ||
      (sex(first) === 'female' && sex(second) !== 'female')
    return swap ? [second, first] : [first, second]
  }

  private addLink(links: Map<string, Structure[]>, personId: string, link: Structure): void {
    if (!this.ids.has(personId)) return
    const list = links.get(personId) ?? []
    list.push(link)
    links.set(personId, list)
  }

  // --- Sources ---

  private source(source: Source): Structure {
    const fields: [string, string | undefined][] = [
      ['TITL', source.title],
      ['AUTH', source.author],
      ['PUBL', source.publication],
      ['ABBR', source.abbreviation],
      ['TEXT', source.text],
    ]
    const children: Structure[] = fields.flatMap(([tag, value]) => (value ? [{ tag, value }] : []))
    if (source.repository) {
      const { gedcomId, name, callNumber } = source.repository
      const pointer =
        (gedcomId === undefined ? undefined : this.repositoryRecords.get(gedcomId)) ??
        this.madeRepository(name)
      children.push({
        tag: 'REPO',
        pointer,
        children: callNumber ? [{ tag: 'CALN', value: callNumber }] : [],
      })
    }
    children.push(...this.identified(source))
    return { tag: 'SOUR', xref: this.ids.get(source.id), children }
  }

  private madeRepository(name: string): string {
    const existing = this.madeRepositories.get(name)
    if (existing !== undefined) return existing
    const id = this.newId('R')
    this.madeRepositories.set(name, id)
    return id
  }

  // --- Photos and documents ---

  /**
   * A photo or document, naming its file as a later download with the files will. GEDCOM 5.5.1
   * has nowhere for its date and place, so they get tags of their own.
   */
  private media(media: Media): Structure {
    const ending = MEDIA_ENDINGS[media.format]
    const file: Structure[] = [{ tag: 'FORM', value: ending }]
    if (media.title) file.push({ tag: 'TITL', value: media.title })
    const children: Structure[] = [
      { tag: 'FILE', value: `media/${media.fileId}.${ending}`, children: file },
    ]
    if (media.date) children.push({ tag: '_DATE', value: writeDate(media.date, '5.5.1').value })
    if (media.place) children.push(place('_PLAC', media.place))
    children.push(...this.annotations(media), { tag: '_UID', value: uidValue(media.id) })
    return { tag: 'OBJE', xref: this.ids.get(media.id), children }
  }

  /**
   * Links to a record's photos and documents, in the order they show. The one a person's main
   * photo was cropped from comes first, marked as some other programs mark theirs.
   */
  private mediaLinks(record: Person | Family | Source): Structure[] {
    const main = 'mainPhoto' in record ? record.mainPhoto?.mediaId : undefined
    const links = (record.media ?? []).flatMap((id) => {
      const pointer = this.ids.get(id)
      return pointer === undefined ? [] : [{ id, pointer }]
    })
    return [...links.filter(({ id }) => id === main), ...links.filter(({ id }) => id !== main)].map(
      ({ id, pointer }) => ({
        tag: 'OBJE',
        pointer,
        children: id === main ? [{ tag: '_PRIM', value: 'Y' }] : [],
      }),
    )
  }

  // --- Notes, citations and raw GEDCOM ---

  /**
   * A record's annotations, its photos and documents, and its own ID as `_UID`, so a downloaded file imported again gives
   * the record the same ID (#194). Import takes the first `_UID` it can use, so another
   * program's ID, kept raw, goes before it, and any it could take instead goes after: that of
   * someone merged into this person (#201).
   */
  private identified(record: Person | Family | Source): Structure[] {
    const isUsable = ({ tag, value }: RawGedcom) =>
      (tag === '_UID' || tag === 'UID') && readUid(value ?? '').kind === 'uuid'
    const raw = record.raw ?? []
    return [
      ...this.annotations({ ...record, raw: undefined }),
      ...this.mediaLinks(record),
      ...raw.filter((node) => !isUsable(node)).map((node) => this.raw(node)),
      { tag: '_UID', value: uidValue(record.id) },
      ...raw.filter(isUsable).map((node) => this.raw(node)),
    ]
  }

  private annotations(holder: {
    notes?: string[] | undefined
    citations?: Citation[] | undefined
    raw?: RawGedcom[] | undefined
  }): Structure[] {
    return [
      ...(holder.notes ?? []).map((note) => ({ tag: 'NOTE', value: note })),
      ...(holder.citations ?? []).flatMap((citation) => this.citation(citation)),
      ...(holder.raw ?? []).map((raw) => this.raw(raw)),
    ]
  }

  /** A citation, or nothing when its source isn't in the tree. */
  private citation(citation: Citation): Structure[] {
    const pointer = this.ids.get(citation.sourceId)
    if (pointer === undefined || !this.tree.sources.some((s) => s.id === citation.sourceId)) {
      return []
    }
    const children: Structure[] = []
    if (citation.page) children.push({ tag: 'PAGE', value: citation.page })
    if (citation.quality !== undefined) {
      children.push({ tag: 'QUAY', value: String(citation.quality) })
    }
    // The import keeps what else DATA held as a raw DATA, which goes back into the same one.
    const raw = citation.raw ?? []
    const data: Structure[] = []
    if (citation.date) data.push({ tag: 'DATE', value: writeDate(citation.date, '5.5.1').value })
    if (citation.text) data.push({ tag: 'TEXT', value: citation.text })
    for (const node of raw)
      if (node.tag === 'DATA') data.push(...node.children.map((c) => this.raw(c)))
    if (data.length > 0) children.push({ tag: 'DATA', children: data })
    children.push(
      ...(citation.notes ?? []).map((note) => ({ tag: 'NOTE', value: note })),
      ...raw.filter((node) => node.tag !== 'DATA').map((node) => this.raw(node)),
    )
    return [{ tag: 'SOUR', pointer, children }]
  }

  private raw(raw: RawGedcom): Structure {
    return {
      tag: raw.tag,
      pointer: raw.pointer === undefined ? undefined : this.link(raw.pointer),
      value: raw.value,
      children: raw.children.map((child) => this.raw(child)),
    }
  }
}

/** Every link in a value's raw GEDCOM. */
function addPointers(value: unknown, into: Set<string>): void {
  walk(value, (key, part) => {
    if (key === 'pointer' && typeof part === 'string') into.add(part)
    return true
  })
}

function place(tag: string, { name, latitude, longitude }: Place): Structure {
  if (latitude === undefined || longitude === undefined) return { tag, value: name }
  const map = [
    { tag: 'LATI', value: coordinate(latitude, 'N', 'S') },
    { tag: 'LONG', value: coordinate(longitude, 'E', 'W') },
  ]
  return { tag, value: name, children: [{ tag: 'MAP', children: map }] }
}

function coordinate(value: number, positive: string, negative: string): string {
  return `${value < 0 ? negative : positive}${String(Math.abs(value))}`
}
