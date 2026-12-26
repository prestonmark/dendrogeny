import {
  LONG_TEXT,
  MEDIUM_TEXT,
  SHORT_TEXT,
  parseDate,
  type Attribute,
  type ChildRelationship,
  type Family,
  type FamilyEvent,
  type Name,
  type Person,
  type PersonEvent,
  type Place,
  type RawGedcom,
} from '@dendrogeny/domain'
import type { GedcomFile, GedcomNode } from './read.ts'

/**
 * Turns the individuals and families of a GEDCOM file into the data model (ADR 0008).
 *
 * Structures it doesn't map are kept as raw GEDCOM on the nearest record, event or name.
 * Warnings carry a code, the tag, the record's GEDCOM ID and a line number, never text from
 * the file. Sources, notes and other records are imported separately.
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
] as const

export type ImportWarningCode = (typeof IMPORT_WARNING_CODES)[number]

export interface ImportWarning {
  code: ImportWarningCode
  tag?: string
  gedcomId?: string
  lineNumber?: number
}

export interface ImportedPeopleAndFamilies {
  people: Person[]
  families: Family[]
  /** In line order. */
  warnings: ImportWarning[]
  /** `CHAN` change stamps dropped: the old program's edit times, not family data. */
  droppedChangeStamps: number
}

export interface ImportOptions {
  /** Makes a new record ID; the import job passes a random UUID generator. */
  newId: () => string
}

// --- Tag tables ---

const PERSON_EVENTS: Record<string, PersonEvent['type']> = {
  BIRT: 'birth',
  CHR: 'christening',
  BAPM: 'baptism',
  ADOP: 'adoption',
  DEAT: 'death',
  BURI: 'burial',
  CREM: 'cremation',
  CENS: 'census',
  RESI: 'residence',
  EMIG: 'emigration',
  IMMI: 'immigration',
  NATU: 'naturalisation',
  GRAD: 'graduation',
  RETI: 'retirement',
  PROB: 'probate',
  WILL: 'will',
}

/** Standard GEDCOM events with no type of their own in the model. */
const PERSON_CUSTOM_EVENTS: Record<string, string> = {
  CONF: 'Confirmation',
  FCOM: 'First communion',
  BARM: 'Bar mitzvah',
  BASM: 'Bat mitzvah',
  BLES: 'Blessing',
  CHRA: 'Adult christening',
  ORDN: 'Ordination',
}

const FAMILY_EVENTS: Record<string, FamilyEvent['type']> = {
  ENGA: 'engagement',
  MARR: 'marriage',
  DIV: 'divorce',
  ANUL: 'annulment',
}

const FAMILY_CUSTOM_EVENTS: Record<string, string> = {
  MARB: 'Marriage banns',
  MARC: 'Marriage contract',
  MARL: 'Marriage licence',
  MARS: 'Marriage settlement',
  DIVF: 'Divorce filed',
  CENS: 'Census',
  RESI: 'Residence',
}

const ATTRIBUTES: Record<string, Attribute['type']> = {
  OCCU: 'occupation',
  EDUC: 'education',
  RELI: 'religion',
  NATI: 'nationality',
  TITL: 'title',
  DSCR: 'physical-description',
}

const CUSTOM_ATTRIBUTES: Record<string, string> = {
  CAST: 'Caste',
  NCHI: 'Number of children',
  NMR: 'Number of marriages',
  PROP: 'Property',
}

const SEXES: Record<string, Person['sex']> = { M: 'male', F: 'female', X: 'other', U: 'unknown' }

const NAME_TYPES: Record<string, Name['type']> = {
  birth: 'birth',
  maiden: 'birth',
  married: 'married',
  aka: 'aka',
}

const PEDIGREES: Record<string, ChildRelationship> = {
  birth: 'birth',
  adopted: 'adopted',
  foster: 'foster',
  step: 'step',
  sealing: 'other',
  other: 'other',
}

/** `_FREL` and `_MREL` values written by Ancestry, Family Tree Maker and Gramps. */
const PARENT_RELATIONSHIPS: Record<string, ChildRelationship> = {
  natural: 'birth',
  birth: 'birth',
  adopted: 'adopted',
  step: 'step',
  stepchild: 'step',
  foster: 'foster',
  unknown: 'unknown',
  guardian: 'other',
  sealed: 'other',
  sealing: 'other',
  sponsored: 'other',
  related: 'other',
  private: 'other',
}

// --- Working state ---

interface Context {
  warnings: ImportWarning[]
  droppedChangeStamps: number
  /** The GEDCOM ID of the record being read, for warnings. */
  record?: string
}

type Target = { kind: 'INDI' | 'FAM'; id: string }

interface PersonLinks {
  gedcomId?: string
  /** Families this person is a child of, with the pedigree from FAMC.PEDI. */
  childOf: Map<string, { node: GedcomNode; pedigree?: ChildRelationship }>
  partnerIn: Map<string, GedcomNode>
  /** Who adopted, from ADOP.FAMC.ADOP, by family ID. */
  adoptedBy: Map<string, 'HUSB' | 'WIFE' | 'BOTH'>
}

interface FamilyDraft {
  family: Family
  husband?: string
  wife?: string
  /** People the family's own lines name, kept or not. */
  mentioned: Set<string>
  /** The HUSB or WIFE line that named each partner. */
  partnerLines: Map<string, GedcomNode>
  /** The CHIL line of each child, for `_FREL` and `_MREL`. */
  childLines: Map<string, GedcomNode>
}

export function importPeopleAndFamilies(
  file: GedcomFile,
  options: ImportOptions,
): ImportedPeopleAndFamilies {
  const context: Context = { warnings: [], droppedChangeStamps: 0 }

  // Every person and family gets its ID first, so links can point forwards.
  const targets = new Map<string, Target>()
  const ids = new Map<GedcomNode, string>()
  for (const record of file.records) {
    if (record.tag !== 'INDI' && record.tag !== 'FAM') continue
    const id = options.newId()
    ids.set(record, id)
    if (record.xref !== undefined && !targets.has(record.xref)) {
      targets.set(record.xref, { kind: record.tag, id })
    }
  }

  const resolve = (node: GedcomNode, kind: Target['kind']): string | undefined => {
    if (node.pointer === undefined || node.pointer === 'VOID') return undefined
    const target = targets.get(node.pointer)
    if (target?.kind === kind) return target.id
    warn(context, 'dropped-link', node)
    return undefined
  }

  const people: Person[] = []
  const links = new Map<string, PersonLinks>()
  const drafts = new Map<string, FamilyDraft>()

  for (const record of file.records) {
    const id = ids.get(record)
    if (id === undefined) continue
    context.record = record.xref
    if (record.tag === 'INDI') {
      const [person, personLinks] = readPerson(record, id, context, resolve)
      people.push(person)
      links.set(id, personLinks)
    } else {
      drafts.set(id, readFamily(record, id, context, resolve))
    }
  }
  context.record = undefined

  reconcileLinks(people, links, drafts, context)
  for (const draft of drafts.values()) setRelationships(draft, links, context)

  context.warnings.sort((a, b) => (a.lineNumber ?? Infinity) - (b.lineNumber ?? Infinity))
  return {
    people,
    families: [...drafts.values()].map((draft) => draft.family),
    warnings: context.warnings,
    droppedChangeStamps: context.droppedChangeStamps,
  }
}

// --- People ---

function readPerson(
  record: GedcomNode,
  id: string,
  context: Context,
  resolve: (node: GedcomNode, kind: Target['kind']) => string | undefined,
): [Person, PersonLinks] {
  const person: Person = { id, sex: 'unknown', names: [], version: 1 }
  const gedcomId = gedcomIdOf(record)
  if (gedcomId !== undefined) person.gedcomId = gedcomId
  const personLinks: PersonLinks = {
    childOf: new Map(),
    partnerIn: new Map(),
    adoptedBy: new Map(),
  }
  if (gedcomId !== undefined) personLinks.gedcomId = gedcomId

  const events: PersonEvent[] = []
  const attributes: Attribute[] = []
  const raw: RawGedcom[] = []

  for (const node of record.children) {
    const eventType = PERSON_EVENTS[node.tag]
    const customEvent = PERSON_CUSTOM_EVENTS[node.tag]
    const attributeType = ATTRIBUTES[node.tag]
    const customAttribute = CUSTOM_ATTRIBUTES[node.tag]

    if (node.tag === 'NAME') {
      const name = readName(node, context)
      if (name) person.names.push(name)
    } else if (node.tag === 'SEX') {
      person.sex = readSex(node, context)
    } else if (node.tag === 'CHAN') {
      context.droppedChangeStamps++
    } else if (node.tag === 'FAMC') {
      const familyId = resolve(node, 'FAM')
      if (familyId !== undefined && !personLinks.childOf.has(familyId)) {
        const pedigree = readPedigree(node, context)
        personLinks.childOf.set(familyId, pedigree ? { node, pedigree } : { node })
      }
    } else if (node.tag === 'FAMS') {
      const familyId = resolve(node, 'FAM')
      if (familyId !== undefined && !personLinks.partnerIn.has(familyId)) {
        personLinks.partnerIn.set(familyId, node)
      }
    } else if (eventType !== undefined || customEvent !== undefined || node.tag === 'EVEN') {
      const event: PersonEvent = { type: eventType ?? 'custom' }
      if (eventType === undefined) event.label = customEvent ?? 'Event'
      readEventDetails(node, event, context, (child) => {
        // ADOP.FAMC says which family adopted, and ADOP.FAMC.ADOP which partner.
        if (node.tag !== 'ADOP' || child.tag !== 'FAMC') return false
        const familyId = resolve(child, 'FAM')
        const who = child.children.find((grandchild) => grandchild.tag === 'ADOP')?.value
        const adopter = who?.trim().toUpperCase()
        if (familyId !== undefined) {
          personLinks.adoptedBy.set(
            familyId,
            adopter === 'HUSB' || adopter === 'WIFE' ? adopter : 'BOTH',
          )
        }
        return true
      })
      events.push(event)
    } else if (
      (attributeType !== undefined || customAttribute !== undefined || node.tag === 'FACT') &&
      node.value?.trim()
    ) {
      const attribute: Attribute = {
        type: attributeType ?? 'custom',
        value: shorten(node.value.trim(), MEDIUM_TEXT, node, context),
      }
      if (attributeType === undefined) attribute.label = customAttribute ?? 'Fact'
      readEventDetails(node, attribute, context)
      attributes.push(attribute)
    } else {
      raw.push(toRaw(node, context))
    }
  }

  if (events.length > 0) person.events = events
  if (attributes.length > 0) person.attributes = attributes
  if (raw.length > 0) person.raw = raw
  return [person, personLinks]
}

function readName(node: GedcomNode, context: Context): Name | undefined {
  const parts = fromValue(node.value ?? '')
  const name: Name = {}
  const raw: RawGedcom[] = []
  const part = (tag: string) => node.children.find((child) => child.tag === tag)

  for (const child of node.children) {
    if (!['NPFX', 'GIVN', 'NICK', 'SPFX', 'SURN', 'NSFX', 'TYPE'].includes(child.tag)) {
      raw.push(toRaw(child, context))
    }
  }

  const prefix = clean(part('NPFX')?.value)
  const surnamePrefix = clean(part('SPFX')?.value)
  const fields: [
    keyof Omit<Name, 'type' | 'notes' | 'citations' | 'raw'>,
    string | undefined,
    GedcomNode,
  ][] = [
    ['prefix', prefix, part('NPFX') ?? node],
    [
      'given',
      clean(part('GIVN')?.value) ?? withoutLeading(parts.given, prefix),
      part('GIVN') ?? node,
    ],
    ['surnamePrefix', surnamePrefix, part('SPFX') ?? node],
    [
      'surname',
      clean(part('SURN')?.value) ?? withoutLeading(parts.surname, surnamePrefix),
      part('SURN') ?? node,
    ],
    ['suffix', clean(part('NSFX')?.value) ?? parts.suffix, part('NSFX') ?? node],
    ['nickname', clean(part('NICK')?.value), part('NICK') ?? node],
  ]
  for (const [field, value, source] of fields) {
    if (value !== undefined) name[field] = shorten(value, SHORT_TEXT, source, context)
  }
  if (!name.given && !name.surname && !name.nickname) return undefined

  const type = clean(part('TYPE')?.value)?.toLowerCase()
  if (type !== undefined) name.type = NAME_TYPES[type] ?? 'other'
  if (raw.length > 0) name.raw = raw
  return name
}

/** Splits `Given /Surname/ Suffix`. */
function fromValue(value: string): { given?: string; surname?: string; suffix?: string } {
  const first = value.indexOf('/')
  if (first === -1) return { given: clean(value) }
  const second = value.indexOf('/', first + 1)
  const result: { given?: string; surname?: string; suffix?: string } = {}
  const given = clean(value.slice(0, first))
  const surname = clean(value.slice(first + 1, second === -1 ? undefined : second))
  const suffix = second === -1 ? undefined : clean(value.slice(second + 1))
  if (given !== undefined) result.given = given
  if (surname !== undefined) result.surname = surname
  if (suffix !== undefined) result.suffix = suffix
  return result
}

function withoutLeading(text: string | undefined, prefix: string | undefined): string | undefined {
  if (text === undefined || prefix === undefined || !text.startsWith(prefix)) return text
  return clean(text.slice(prefix.length))
}

function readSex(node: GedcomNode, context: Context): Person['sex'] {
  const value = node.value?.trim().toUpperCase()
  if (!value) return 'unknown'
  const sex = SEXES[value]
  if (sex === undefined) warn(context, 'unrecognised-value', node)
  return sex ?? 'unknown'
}

function readPedigree(famc: GedcomNode, context: Context): ChildRelationship | undefined {
  const node = famc.children.find((child) => child.tag === 'PEDI')
  const value = node?.value?.trim().toLowerCase()
  if (!node || !value) return undefined
  const pedigree = PEDIGREES[value]
  if (pedigree === undefined) warn(context, 'unrecognised-value', node)
  return pedigree ?? 'other'
}

// --- Events and attributes ---

type EventLike = PersonEvent | FamilyEvent | Attribute

/**
 * Reads date, place, type, age, cause and an event's own text, keeping anything else raw.
 * `consume` lets the caller take structures it handles itself.
 */
function readEventDetails(
  node: GedcomNode,
  event: EventLike,
  context: Context,
  consume: (child: GedcomNode) => boolean = () => false,
): void {
  const isAttribute = 'value' in event
  const raw: RawGedcom[] = []

  // An event's own text describes it; `Y` only says that it happened.
  if (!isAttribute) {
    const text = clean(node.value)
    if (text !== undefined && text.toUpperCase() !== 'Y') {
      event.description = shorten(text, MEDIUM_TEXT, node, context)
    }
  }

  for (const child of node.children) {
    if (consume(child)) continue
    switch (child.tag) {
      case 'DATE': {
        const phrase = child.children.find((grandchild) => grandchild.tag === 'PHRASE')?.value
        const { date, warning } = parseDate(child.value ?? '', phrase)
        if (warning) warn(context, warning, child)
        event.date = date
        break
      }
      case 'PLAC': {
        const place = readPlace(child, context, raw)
        if (place) event.place = place
        break
      }
      case 'TYPE': {
        const text = clean(child.value)
        if (text === undefined) break
        if (event.type === 'custom' && (node.tag === 'EVEN' || node.tag === 'FACT')) {
          event.label = shorten(text, SHORT_TEXT, child, context)
        } else if (event.description === undefined) {
          event.description = shorten(text, MEDIUM_TEXT, child, context)
        } else {
          raw.push(toRaw(child, context))
        }
        break
      }
      case 'AGE': {
        const age = clean(child.value)
        if (age !== undefined) event.age = shorten(age, 50, child, context)
        break
      }
      case 'CAUS': {
        const cause = clean(child.value)
        if (cause !== undefined) event.cause = shorten(cause, MEDIUM_TEXT, child, context)
        break
      }
      default:
        raw.push(toRaw(child, context))
    }
  }
  if (raw.length > 0) event.raw = raw
}

function readPlace(node: GedcomNode, context: Context, raw: RawGedcom[]): Place | undefined {
  const name = clean(node.value)
  for (const child of node.children) {
    // FORM describes how place names are laid out, not the place.
    if (child.tag !== 'MAP' && child.tag !== 'FORM') raw.push(toRaw(child, context))
  }
  if (name === undefined) return undefined

  const place: Place = { name: shorten(name, SHORT_TEXT, node, context) }
  const map = node.children.find((child) => child.tag === 'MAP')
  const latitude = coordinate(
    map?.children.find((child) => child.tag === 'LATI')?.value,
    'N',
    'S',
    90,
  )
  const longitude = coordinate(
    map?.children.find((child) => child.tag === 'LONG')?.value,
    'E',
    'W',
    180,
  )
  if (latitude !== undefined && longitude !== undefined) {
    place.latitude = latitude
    place.longitude = longitude
  }
  return place
}

/** Reads `N45.1234`, `W12.5` or a signed number. */
function coordinate(
  text: string | undefined,
  positive: string,
  negative: string,
  limit: number,
): number | undefined {
  const match = /^([NSEW])?\s*(-?\d+(?:\.\d+)?)$/i.exec(text?.trim() ?? '')
  if (!match) return undefined
  const hemisphere = match[1]?.toUpperCase()
  if (hemisphere !== undefined && hemisphere !== positive && hemisphere !== negative)
    return undefined
  const value = Number(match[2]) * (hemisphere === negative ? -1 : 1)
  return Math.abs(value) <= limit ? value : undefined
}

// --- Families ---

function readFamily(
  record: GedcomNode,
  id: string,
  context: Context,
  resolve: (node: GedcomNode, kind: Target['kind']) => string | undefined,
): FamilyDraft {
  const family: Family = { id, partners: [], children: [], version: 1 }
  const gedcomId = gedcomIdOf(record)
  if (gedcomId !== undefined) family.gedcomId = gedcomId
  const draft: FamilyDraft = {
    family,
    mentioned: new Set(),
    partnerLines: new Map(),
    childLines: new Map(),
  }
  const events: FamilyEvent[] = []
  const raw: RawGedcom[] = []

  for (const node of record.children) {
    const eventType = FAMILY_EVENTS[node.tag]
    const customEvent = FAMILY_CUSTOM_EVENTS[node.tag]
    if (node.tag === 'HUSB' || node.tag === 'WIFE') {
      const personId = resolve(node, 'INDI')
      if (personId === undefined) continue
      draft.mentioned.add(personId)
      const role = node.tag === 'HUSB' ? 'husband' : 'wife'
      if (draft[role] !== undefined) {
        warn(context, 'extra-partner', node)
      } else if (draft.husband === personId || draft.wife === personId) {
        warn(context, 'partner-twice', node)
      } else {
        draft[role] = personId
        draft.partnerLines.set(personId, node)
      }
    } else if (node.tag === 'CHIL') {
      const personId = resolve(node, 'INDI')
      if (personId === undefined) continue
      draft.mentioned.add(personId)
      if (draft.childLines.has(personId)) {
        warn(context, 'child-twice', node)
      } else {
        draft.childLines.set(personId, node)
      }
    } else if (node.tag === 'CHAN') {
      context.droppedChangeStamps++
    } else if (eventType !== undefined || customEvent !== undefined || node.tag === 'EVEN') {
      const event: FamilyEvent = { type: eventType ?? 'custom' }
      if (eventType === undefined) event.label = customEvent ?? 'Event'
      readEventDetails(node, event, context)
      events.push(event)
    } else {
      raw.push(toRaw(node, context))
    }
  }

  family.partners = [draft.husband, draft.wife].filter((partner) => partner !== undefined)
  for (const [personId, node] of draft.childLines) {
    if (family.partners.includes(personId)) {
      warn(context, 'child-is-partner', node)
      draft.childLines.delete(personId)
    } else {
      family.children.push({ personId })
    }
  }
  if (events.length > 0) family.events = events
  if (raw.length > 0) family.raw = raw
  return draft
}

/** Checks that people and families agree about their links, and fills in one-sided ones. */
function reconcileLinks(
  people: Person[],
  links: Map<string, PersonLinks>,
  drafts: Map<string, FamilyDraft>,
  context: Context,
): void {
  for (const draft of drafts.values()) {
    const familyGedcomId = draft.family.gedcomId
    for (const [personId, node] of draft.partnerLines) {
      if (!links.get(personId)?.partnerIn.has(draft.family.id)) {
        warn(context, 'one-sided-link', node, familyGedcomId)
      }
    }
    for (const [personId, node] of draft.childLines) {
      if (!links.get(personId)?.childOf.has(draft.family.id)) {
        warn(context, 'one-sided-link', node, familyGedcomId)
      }
    }
  }

  for (const person of people) {
    const personLinks = links.get(person.id)
    if (!personLinks) continue
    for (const [familyId, node] of personLinks.partnerIn) {
      const draft = drafts.get(familyId)
      if (!draft || draft.mentioned.has(person.id)) continue
      if (draft.family.partners.length >= 2) {
        warn(context, 'extra-partner', node, personLinks.gedcomId)
        continue
      }
      if (draft.husband === undefined) draft.husband = person.id
      else draft.wife = person.id
      draft.family.partners.push(person.id)
      draft.mentioned.add(person.id)
      warn(context, 'one-sided-link', node, personLinks.gedcomId)
    }
    for (const [familyId, { node }] of personLinks.childOf) {
      const draft = drafts.get(familyId)
      if (!draft || draft.mentioned.has(person.id)) continue
      if (draft.family.partners.includes(person.id)) {
        warn(context, 'child-is-partner', node, personLinks.gedcomId)
        continue
      }
      draft.family.children.push({ personId: person.id })
      draft.mentioned.add(person.id)
      warn(context, 'one-sided-link', node, personLinks.gedcomId)
    }
  }
}

/**
 * Works out each child's relationship to each partner. `_FREL`/`_MREL` win, then
 * ADOP.FAMC.ADOP, then FAMC.PEDI; with none of them the child is a birth child.
 */
function setRelationships(
  draft: FamilyDraft,
  links: Map<string, PersonLinks>,
  context: Context,
): void {
  const roles: ['husband' | 'wife', string | undefined, string][] = [
    ['husband', draft.husband, '_FREL'],
    ['wife', draft.wife, '_MREL'],
  ]
  context.record = draft.family.gedcomId

  for (const child of draft.family.children) {
    const personLinks = links.get(child.personId)
    const pedigree = personLinks?.childOf.get(draft.family.id)?.pedigree
    const adoptedBy = personLinks?.adoptedBy.get(draft.family.id)
    const childLine = draft.childLines.get(child.personId)
    const relationships: Record<string, ChildRelationship> = {}

    for (const [role, partnerId, tag] of roles) {
      if (partnerId === undefined) continue
      let relationship: ChildRelationship = pedigree ?? 'birth'
      if (adoptedBy !== undefined) {
        const named = adoptedBy === 'BOTH' || (adoptedBy === 'HUSB') === (role === 'husband')
        if (named) relationship = 'adopted'
        else if (relationship === 'adopted') relationship = 'birth'
      }
      const override = childLine?.children.find((node) => node.tag === tag)
      const value = override?.value?.trim().toLowerCase()
      if (override && value) {
        const parsed = PARENT_RELATIONSHIPS[value]
        if (parsed === undefined) warn(context, 'unrecognised-value', override)
        relationship = parsed ?? 'other'
      }
      if (relationship !== 'birth') relationships[partnerId] = relationship
    }
    if (Object.keys(relationships).length > 0) child.relationships = relationships
  }
  context.record = undefined
}

// --- Helpers ---

function toRaw(node: GedcomNode, context: Context): RawGedcom {
  const raw: RawGedcom = {
    tag: node.tag,
    children: node.children.map((child) => toRaw(child, context)),
  }
  if (node.xref !== undefined) raw.xref = node.xref
  if (node.pointer !== undefined) raw.pointer = node.pointer
  if (node.value !== undefined) raw.value = shorten(node.value, LONG_TEXT, node, context)
  return raw
}

function gedcomIdOf(record: GedcomNode): string | undefined {
  return record.xref !== undefined && record.xref.length <= 64 ? record.xref : undefined
}

function clean(text: string | undefined): string | undefined {
  const trimmed = text?.trim()
  return trimmed ? trimmed : undefined
}

function shorten(text: string, limit: number, node: GedcomNode, context: Context): string {
  if (text.length <= limit) return text
  warn(context, 'text-shortened', node)
  return text.slice(0, limit)
}

function warn(
  context: Context,
  code: ImportWarningCode,
  node: GedcomNode,
  gedcomId: string | undefined = context.record,
): void {
  const warning: ImportWarning = { code, tag: node.tag, lineNumber: node.lineNumber }
  if (gedcomId !== undefined) warning.gedcomId = gedcomId
  context.warnings.push(warning)
}
