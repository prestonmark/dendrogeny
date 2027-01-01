import type {
  ChangeAbout,
  HistoryActor,
  HistoryCounts,
  HistoryEditEntry,
  HistoryEntry,
  HistoryMedia,
  HistoryMember,
  HistoryRecord,
  Role,
  TreeGraph,
} from '@dendrogeny/domain'
import { NO_NAME } from '../people/relative-words.ts'
import { countWords } from '../photos/words.ts'

/**
 * What the history says of each entry (#197): who made it, when, and a summary in plain
 * English. Names come from the tree as it is now, so someone renamed shows by their new name
 * and someone since deleted by no name at all.
 */

/** A person a summary names: linked while they're in the tree. */
export interface SummaryPerson {
  personId: string
  name: string
}

/** A summary, as text and the people in it, in order. */
export type SummaryPart = string | SummaryPerson

/** Someone named in a summary who is no longer in the tree. */
export const GONE = 'someone no longer in the tree'

/** How many people a summary names before it counts the rest. */
const NAMED = 3

/** The summary as plain text. */
export function summaryText(parts: readonly SummaryPart[]): string {
  return parts.map((part) => (typeof part === 'string' ? part : part.name)).join('')
}

/** Who made an entry, to start a line: "You", their name, or "A former member". */
export function actorWords(by: HistoryActor): string {
  if (by.kind === 'admin') return 'The site admin'
  if (by.kind === 'former') return 'A former member'
  if (by.you) return 'You'
  return by.name ?? by.email ?? 'A member'
}

/**
 * A member an entry names, or who made it, within a sentence: "you", their name, "a former
 * member" or "the site admin".
 */
export function memberWords(member: HistoryMember | HistoryActor): string {
  if (member.kind === 'admin') return 'the site admin'
  if (member.kind === 'former') return 'a former member'
  if (member.you) return 'you'
  return member.name ?? member.email ?? 'a member'
}

/** When an entry was made, in the reader's time zone unless one is given. */
export function formatWhen(iso: string, timeZone?: string): string {
  return (
    new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone !== undefined && { timeZone }),
    })
      .format(new Date(iso))
      // Newer ICU puts a narrow no-break space before AM and PM.
      .replace(/\u202f/g, ' ')
  )
}

/** "1 person", "1,234 people". */
function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

function countsWords({ people, families, sources }: HistoryCounts): string {
  return `${count(people, 'person', 'people')}, ${count(families, 'family', 'families')} and ${count(sources, 'source', 'sources')}`
}

const ROLE_WORDS: Record<Role, string> = {
  viewer: 'a viewer',
  editor: 'an editor',
  owner: 'an owner',
}

/** A person in a summary: linked by their name now, or words for someone who has gone. */
function personPart(graph: TreeGraph, personId: string): SummaryPart {
  const person = graph.people.find((candidate) => candidate.id === personId)
  return person ? { personId, name: person.name || NO_NAME } : GONE
}

/** Such as "A, B, C and 2 others", each person a part of its own. */
function peopleParts(graph: TreeGraph, personIds: readonly string[]): SummaryPart[] {
  const named = personIds.slice(0, NAMED).map((personId) => personPart(graph, personId))
  const others = personIds.length - named.length
  const items: SummaryPart[] =
    others > 0 ? [...named, count(others, 'other', 'others')] : [...named]
  return items.flatMap((item, index) => {
    if (index === 0) return [item]
    return [index === items.length - 1 ? ' and ' : ', ', item]
  })
}

/**
 * How a person added relates to the families changed with them, from the tree as it is now:
 * a child of a family's partners, a parent of its children, or a partner of the other partner.
 */
function relationParts(
  graph: TreeGraph,
  personId: string,
  familyIds: ReadonlySet<string>,
): SummaryPart[] {
  const families = graph.families.filter((family) => familyIds.has(family.id))
  const asChild = families.find(
    (family) =>
      family.partners.length > 0 && family.children.some((child) => child.personId === personId),
  )
  if (asChild) return [' as a child of ', ...peopleParts(graph, asChild.partners)]
  const asPartner = families.filter((family) => family.partners.includes(personId))
  const asParent = asPartner.find((family) => family.children.length > 0)
  if (asParent) {
    return [
      ' as a parent of ',
      ...peopleParts(
        graph,
        asParent.children.map((child) => child.personId),
      ),
    ]
  }
  const other = asPartner
    .flatMap((family) => family.partners)
    .find((partnerId) => partnerId !== personId)
  return other === undefined ? [] : [' as a partner of ', personPart(graph, other)]
}

/** What each type of record is called where its name isn't known. */
export const RECORD_NOUNS: Record<HistoryRecord['type'], string> = {
  person: 'person',
  family: 'family',
  source: 'source',
  media: 'photo or document',
}

const VERBS: Record<HistoryRecord['action'], string> = {
  create: 'Added',
  update: 'Edited',
  delete: 'Deleted',
}

/** What an entry says of a photo or document. Those made before #243 don't say which it was. */
type MediaSaid = Pick<HistoryMedia, 'id' | 'change'> & { format?: HistoryMedia['format'] }

const MEDIA_CHANGES = { create: 'added', update: 'edited', delete: 'deleted' } as const

function mediaSaid({ media, records }: HistoryEditEntry): readonly MediaSaid[] {
  return (
    media ??
    records
      .filter(({ type }) => type === 'media')
      .map(({ id, action }) => ({ id, change: MEDIA_CHANGES[action] }))
  )
}

/** "a photo", "2 photos and 1 document", or "a photo or document" where it isn't known which. */
function mediaWords(media: readonly MediaSaid[]): string {
  if (media.some(({ format }) => format === undefined)) {
    return media.length === 1
      ? `a ${RECORD_NOUNS.media}`
      : `${String(media.length)} photos or documents`
  }
  const documents = media.filter(({ format }) => format === 'pdf').length
  if (media.length === 1) return documents === 1 ? 'a document' : 'a photo'
  return countWords({ photos: media.length - documents, documents })
}

/** Who or what an edit linked or unlinked: people if there are any, then families, then sources. */
function holderParts(records: readonly HistoryRecord[], graph: TreeGraph): SummaryPart[] {
  const ids = (type: HistoryRecord['type']) =>
    records.filter((each) => each.type === type && each.action !== 'delete').map(({ id }) => id)
  const people = ids('person')
  if (people.length > 0) return peopleParts(graph, people)
  const families = ids('family')
  if (families.length > 1) return [count(families.length, 'family', 'families')]
  if (families.length === 1) {
    const family = graph.families.find(({ id }) => id === families[0])
    return family && family.partners.length > 0
      ? ['the family of ', ...peopleParts(graph, family.partners)]
      : ['a family']
  }
  const sources = ids('source')
  if (sources.length === 0) return []
  return [sources.length === 1 ? 'a source' : count(sources.length, 'source', 'sources')]
}

/**
 * What an edit did to photos and documents (#243), or undid, if that's what it was about. An
 * undo's entry has the opposite of what it undid: undoing a deletion adds the photo again.
 */
function mediaSummary(
  entry: HistoryEditEntry,
  graph: TreeGraph,
  undid: boolean,
): SummaryPart[] | undefined {
  const media = mediaSaid(entry)
  const of = (change: HistoryMedia['change']) => media.filter((each) => each.change === change)
  const withHolders = (words: string, link: string): SummaryPart[] => {
    const holders = holderParts(entry.records, graph)
    return holders.length > 0 ? [`${words} ${link} `, ...holders] : [words]
  }

  const added = of('added')
  if (added.length > 0) {
    const words = mediaWords(added)
    return undid ? [`Undid deleting ${words}`] : withHolders(`Added ${words}`, 'to')
  }
  const deleted = of('deleted')
  if (deleted.length > 0) return [`${undid ? 'Undid adding' : 'Deleted'} ${mediaWords(deleted)}`]
  const edited = of('edited')
  if (edited.length > 0) return [`${undid ? 'Undid a change to' : 'Edited'} ${mediaWords(edited)}`]

  const [linked, unlinked] = [of('linked'), of('unlinked')]
  if (linked.length > 0 && unlinked.length > 0) {
    const each = [...new Map([...linked, ...unlinked].map((said) => [said.id, said])).values()]
    return [`${undid ? 'Undid a change to' : 'Changed'} the links of ${mediaWords(each)}`]
  }
  if (linked.length > 0) {
    const words = mediaWords(linked)
    return undid
      ? withHolders(`Undid unlinking ${words}`, 'from')
      : withHolders(`Linked ${words}`, 'to')
  }
  if (unlinked.length > 0) {
    const words = mediaWords(unlinked)
    return undid
      ? withHolders(`Undid linking ${words}`, 'to')
      : withHolders(`Unlinked ${words}`, 'from')
  }
  return undefined
}

/** An edit's summary, from the records it wrote, most telling first. */
function editSummary(entry: HistoryEditEntry, graph: TreeGraph): SummaryPart[] {
  const { records } = entry
  const ids = (type: HistoryRecord['type'], action?: HistoryRecord['action']) =>
    records
      .filter(
        (record) => record.type === type && (action === undefined || record.action === action),
      )
      .map((record) => record.id)
  const created = ids('person', 'create')
  const deleted = ids('person', 'delete')
  const updated = ids('person', 'update')
  const families = ids('family')

  if (created.length === 1 && created[0] !== undefined) {
    return [
      'Added ',
      personPart(graph, created[0]),
      ...relationParts(graph, created[0], new Set(families)),
    ]
  }
  if (created.length > 1) return ['Added ', ...peopleParts(graph, created)]
  // A deleted person's name has gone with them: the entry's page has it, from the copy.
  if (deleted.length > 0) {
    return [
      deleted.length === 1
        ? 'Deleted a person'
        : `Deleted ${count(deleted.length, 'person', 'people')}`,
    ]
  }
  // Ahead of whoever it was linked to, whose own details are as they were.
  const media = mediaSummary(entry, graph, false)
  if (media) return media
  if (updated.length > 0) return ['Edited ', ...peopleParts(graph, updated)]
  if (families.length > 1) return [`Changed ${count(families.length, 'family', 'families')}`]
  if (families.length === 1) {
    const family = graph.families.find((candidate) => candidate.id === families[0])
    if (!family || family.partners.length === 0) return ['Changed a family']
    return ['Changed the family of ', ...peopleParts(graph, family.partners)]
  }
  const sources = records.filter((record) => record.type === 'source')
  const first = sources[0]
  if (first) {
    const verb = VERBS[first.action]
    return [
      sources.length === 1
        ? `${verb} a source`
        : `${verb} ${count(sources.length, 'source', 'sources')}`,
    ]
  }
  return ['Changed the tree']
}

/** The summary of an edit that put something back (#198). */
function putBackSummary(
  about: Exclude<ChangeAbout, { kind: 'merge' }>,
  entry: HistoryEditEntry,
  graph: TreeGraph,
): SummaryPart[] {
  const { records } = entry
  if (about.kind === 'restore') {
    return [
      'Restored an earlier version of ',
      about.type === 'person' ? personPart(graph, about.id) : `a ${RECORD_NOUNS[about.type]}`,
    ]
  }
  const people = records.filter((record) => record.type === 'person')
  const media = people.every((record) => record.action === 'update')
    ? mediaSummary(entry, graph, true)
    : undefined
  if (media) return media
  const back = people.filter((record) => record.action !== 'delete')
  if (back.length > 0) {
    return [
      'Undid a change to ',
      ...peopleParts(
        graph,
        back.map((record) => record.id),
      ),
    ]
  }
  // Undoing an addition deletes them, so their names have gone.
  if (people.length > 0) {
    return [
      people.length === 1
        ? 'Undid adding a person'
        : `Undid adding ${count(people.length, 'person', 'people')}`,
    ]
  }
  const families = records.filter((record) => record.type === 'family')
  if (families.length > 1) {
    return [`Undid a change to ${count(families.length, 'family', 'families')}`]
  }
  if (families.length === 1) {
    const family = graph.families.find((candidate) => candidate.id === families[0]?.id)
    return family && family.partners.length > 0
      ? ['Undid a change to the family of ', ...peopleParts(graph, family.partners)]
      : ['Undid a change to a family']
  }
  const sources = records.filter((record) => record.type === 'source')
  return [
    sources.length === 1
      ? 'Undid a change to a source'
      : `Undid a change to ${count(sources.length, 'source', 'sources')}`,
  ]
}

/** What an entry did, in plain English, with the people it names. */
export function entrySummary(entry: HistoryEntry, graph: TreeGraph): SummaryPart[] {
  switch (entry.kind) {
    case 'edit':
      if (entry.about?.kind === 'merge') {
        return ['Merged two records of ', personPart(graph, entry.about.kept)]
      }
      return entry.about ? putBackSummary(entry.about, entry, graph) : editSummary(entry, graph)
    case 'home_person':
      return entry.personId === undefined
        ? ['Cleared the home person']
        : ['Set the home person to ', personPart(graph, entry.personId)]
    case 'rename':
      return ['Renamed the tree']
    case 'member_invited':
      return [`Invited ${memberWords(entry.member)} as ${ROLE_WORDS[entry.role]}`]
    case 'member_role':
      return [`Made ${memberWords(entry.member)} ${ROLE_WORDS[entry.role]}`]
    case 'member_removed':
      return [`Removed ${memberWords(entry.member)} from the tree`]
    case 'member_left':
      return ['Left the tree']
    case 'import':
      if (entry.outcome === 'started') return ['Started merging a file into the tree']
      if (entry.outcome === 'failed' || !entry.counts) {
        return ['Tried to import a file, which failed']
      }
      return [
        entry.changed
          ? `Merged a file into the tree: added ${countsWords(entry.counts)}; changed ${countsWords(entry.changed)}`
          : `Imported ${countsWords(entry.counts)}`,
      ]
    case 'clear':
      if (entry.outcome === 'done' && entry.counts) {
        return [`Cleared the tree of ${countsWords(entry.counts)}`]
      }
      return [
        entry.deletesTree
          ? 'Tried to delete the tree, which failed'
          : 'Tried to clear the tree, which failed',
      ]
    case 'download':
      return ['Downloaded the tree']
    case 'cloned':
      return ['Cloned the tree']
    case 'copied_from_tree':
      return ['Copied from another tree']
    case 'history_removed':
      return [
        'Removed the history of ',
        entry.record.type === 'person'
          ? personPart(graph, entry.record.id)
          : `a ${RECORD_NOUNS[entry.record.type]}`,
      ]
  }
}
