import {
  MAX_HISTORY_MEDIA,
  MAX_LINKS_PER_MEDIA,
  type Change,
  type Citation,
  type Family,
  type HistoryMedia,
  type MainPhoto,
  type Media,
  type Person,
  type RecordType,
  type Source,
  type ValidationIssue,
} from '@dendrogeny/domain'
import type {
  Conflict,
  FileChange,
  RecordKey,
  RecordWrite,
  TypedRecord,
  Unversioned,
} from '../records/repository.ts'

/**
 * Turns a changes request into what storage writes (ADR 0009): the requested writes, the
 * records they link to that must exist, the files they start or stop using (ADR 0015), and the
 * cascades that keep links whole when a person, source, photo or document is deleted. Pure, so
 * it is tested without a database.
 */

/** The stored records a plan reads; only the kinds `storedRecordsNeeded` asks for. */
export interface StoredRecords {
  people: readonly Person[]
  families: readonly Family[]
  sources: readonly Source[]
  /** With those `unlinkedMedia` names, whether or not the others are needed. */
  media: readonly Media[]
  /** Those `recordsToRead` names, as far as they exist. */
  current: readonly TypedRecord[]
}

export type Plan =
  | {
      ok: true
      writes: RecordWrite[]
      requireExisting: RecordKey[]
      files: FileChange[]
      /** What the history says happened to photos and documents (#243). */
      media: HistoryMedia[]
      /** Worked out from every stored record of a kind, so only right at the tree version read. */
      pinned: boolean
    }
  /** The request contradicts itself, or asks for what's never allowed. */
  | { ok: false; issues: ValidationIssue[]; conflicts?: undefined }
  /** The tree isn't as the request takes it to be. */
  | { ok: false; conflicts: Conflict[]; issues?: undefined }

type Path = (string | number)[]

function keyText(type: RecordType, id: string): string {
  return `${type}#${id}`
}

function deletedIds(changes: readonly Change[], type: RecordType): Set<string> {
  return new Set(
    changes.flatMap((change) =>
      change.action === 'delete' && change.type === type ? [change.id] : [],
    ),
  )
}

/** The media a record is linked to. */
const mediaOf = (record: { media?: string[] | undefined }): string[] => record.media ?? []

/** Whether a plan is only right if the stored copy is at the version the request names. */
function isCompared(change: Change): boolean {
  if (change.action === 'create') return false
  if (change.type === 'media') return true
  return change.action === 'update' && mediaOf(change.record).length > 0
}

const keyOf = (change: Change): RecordKey => ({
  type: change.type,
  id: change.action === 'delete' ? change.id : change.record.id,
})

/**
 * The stored copies a plan compares the request with: media changed, for their files, people
 * updated or deleted, for their main photos, and every other record updated, for the media it's
 * linked to and unlinked from.
 */
export function recordsToRead(changes: readonly Change[]): RecordKey[] {
  return changes
    .filter(
      ({ action, type }) =>
        action === 'update' || (action === 'delete' && (type === 'media' || type === 'person')),
    )
    .map(keyOf)
}

interface MediaLink {
  mediaId: string
  /** Whether the record linked to it is being created or updated. */
  action: 'create' | 'update'
  path: Path
}

/**
 * The links to media that the request adds. Those a record already has aren't checked again:
 * the version it's updated from had them, and deleting the media would have changed it.
 */
function newMediaLinks(
  changes: readonly Change[],
  current: ReadonlyMap<string, TypedRecord>,
): MediaLink[] {
  return changes.flatMap((change, index) => {
    if (change.action === 'delete' || change.type === 'media') return []
    const stored =
      change.action === 'update'
        ? current.get(keyText(change.type, change.record.id))?.record
        : undefined
    const had = new Set(stored && 'media' in stored ? stored.media : [])
    return mediaOf(change.record).flatMap((mediaId, at) =>
      had.has(mediaId)
        ? []
        : [{ mediaId, action: change.action, path: ['changes', index, 'record', 'media', at] }],
    )
  })
}

/** The media each updated record is no longer linked to, once each. */
export function unlinkedMedia(
  changes: readonly Change[],
  current: readonly TypedRecord[],
): string[] {
  const stored = byKey(current)
  const ids = changes.flatMap((change) => {
    if (change.action !== 'update' || change.type === 'media') return []
    const record = stored.get(keyText(change.type, change.record.id))?.record
    const kept = new Set(mediaOf(change.record))
    return record && 'media' in record ? mediaOf(record).filter((id) => !kept.has(id)) : []
  })
  return [...new Set(ids)]
}

/**
 * What the history says happened to photos and documents (#243): those the request changes
 * itself, then links made and taken away by updating a record. Someone added or deleted with
 * photos says enough on their own.
 */
function mediaChanges(
  changes: readonly Change[],
  links: readonly MediaLink[],
  { current, media }: StoredRecords,
): HistoryMedia[] {
  const known = new Map(media.map((record) => [record.id, record]))
  for (const { type, record } of current) if (type === 'media') known.set(record.id, record)

  const said: HistoryMedia[] = []
  const say = (
    change: HistoryMedia['change'],
    record: Pick<Media, 'id' | 'fileId' | 'format'> | undefined,
  ) => {
    if (!record || said.length >= MAX_HISTORY_MEDIA) return
    said.push({ id: record.id, change, fileId: record.fileId, format: record.format })
  }
  const changed = new Set<string>()
  for (const change of changes) {
    if (change.type !== 'media') continue
    const { id } = keyOf(change)
    changed.add(id)
    if (change.action === 'create') say('added', change.record)
    else say(change.action === 'update' ? 'edited' : 'deleted', known.get(id))
  }
  const linked = new Set(
    links.flatMap(({ mediaId, action }) => (action === 'update' ? [mediaId] : [])),
  )
  for (const id of linked) if (!changed.has(id)) say('linked', known.get(id))
  for (const id of unlinkedMedia(changes, current)) {
    if (!changed.has(id)) say('unlinked', known.get(id))
  }
  return said
}

const byKey = (records: readonly TypedRecord[]) =>
  new Map(records.map((item) => [keyText(item.type, item.record.id), item]))

function createdMedia(changes: readonly Change[]): Set<string> {
  return new Set(
    changes.flatMap((change) =>
      change.action === 'create' && change.type === 'media' ? [change.record.id] : [],
    ),
  )
}

/** Whether the request links media already in the tree to something new. */
function linksStoredMedia(changes: readonly Change[], links: readonly MediaLink[]): boolean {
  const created = createdMedia(changes)
  return links.some(({ mediaId }) => !created.has(mediaId))
}

/**
 * Which kinds of stored record a plan needs all of: families to delete a person, and everything
 * that can cite a source or be linked to media to delete one. A new link to media already in the
 * tree needs the media, to see it's there, and all that can be linked, to count its links.
 */
export function storedRecordsNeeded(
  changes: readonly Change[],
  current: readonly TypedRecord[],
): { people: boolean; families: boolean; sources: boolean; media: boolean } {
  const people = deletedIds(changes, 'person').size > 0
  const sources = deletedIds(changes, 'source').size > 0
  const media = deletedIds(changes, 'media').size > 0
  const linking = linksStoredMedia(changes, newMediaLinks(changes, byKey(current)))
  return {
    people: sources || media || linking,
    families: people || sources || media || linking,
    sources: media || linking,
    media: linking,
  }
}

interface Cited {
  citations?: Citation[] | undefined
}

/** Every citation list in a person or family, with its path, in a fixed order. */
function citationLists(record: Unversioned<Person> | Unversioned<Family>): [Cited, Path][] {
  const lists: [Cited, Path][] = []
  if ('names' in record) {
    record.names.forEach((name, index) => lists.push([name, ['names', index]]))
  }
  ;(record.events ?? []).forEach((event, index) => lists.push([event, ['events', index]]))
  if ('attributes' in record) {
    ;(record.attributes ?? []).forEach((attribute, index) =>
      lists.push([attribute, ['attributes', index]]),
    )
  }
  lists.push([record, []])
  return lists
}

/** The record without citations of the given sources, or undefined when it cites none. */
function withoutCitations<T extends Unversioned<Person> | Unversioned<Family>>(
  record: T,
  sources: Set<string>,
): T | undefined {
  const cites = (holder: Cited) =>
    (holder.citations ?? []).some((citation) => sources.has(citation.sourceId))
  if (!citationLists(record).some(([holder]) => cites(holder))) return undefined

  const strip = <H extends Cited>(holder: H): H => {
    if (!cites(holder)) return holder
    const kept = (holder.citations ?? []).filter((citation) => !sources.has(citation.sourceId))
    const rest: Cited = { ...holder }
    delete rest.citations
    return (kept.length > 0 ? { ...rest, citations: kept } : rest) as H
  }

  const copy = strip({ ...record })
  if ('names' in copy) copy.names = copy.names.map(strip)
  if (copy.events) copy.events = copy.events.map(strip) as typeof copy.events
  if ('attributes' in copy && copy.attributes) copy.attributes = copy.attributes.map(strip)
  return copy
}

/** The record without the given media, or undefined when it's linked to none of them. */
function withoutMedia<T extends { media?: string[] | undefined }>(
  record: T,
  media: ReadonlySet<string>,
): T | undefined {
  if (!mediaOf(record).some((id) => media.has(id))) return undefined
  const kept = mediaOf(record).filter((id) => !media.has(id))
  const rest = { ...record }
  delete rest.media
  return kept.length > 0 ? { ...rest, media: kept } : rest
}

/** The family without the given people, or undefined when none of them is in it. */
function withoutPeople(
  family: Unversioned<Family>,
  people: Set<string>,
): Unversioned<Family> | undefined {
  const involved =
    family.partners.some((id) => people.has(id)) ||
    family.children.some((child) => people.has(child.personId))
  if (!involved) return undefined
  return {
    ...family,
    partners: family.partners.filter((id) => !people.has(id)),
    children: family.children
      .filter((child) => !people.has(child.personId))
      .map((child) => {
        if (!child.relationships) return child
        const relationships = Object.fromEntries(
          Object.entries(child.relationships).filter(([partnerId]) => !people.has(partnerId)),
        )
        return Object.keys(relationships).length > 0
          ? { personId: child.personId, relationships }
          : { personId: child.personId }
      }),
  }
}

function unversioned<T extends { version: number }>(record: T): Unversioned<T> {
  const content: Partial<T> = { ...record }
  delete content.version
  return content as Unversioned<T>
}

/**
 * The records compared that have gone, or aren't at the version the request says. Someone read
 * only for their main photo isn't among them: the write itself refuses to change another version.
 */
function staleRecords(
  changes: readonly Change[],
  current: ReadonlyMap<string, TypedRecord>,
): Conflict[] {
  const expected = new Map(
    changes.flatMap((change) =>
      change.action === 'create'
        ? []
        : [
            [
              keyText(change.type, change.action === 'delete' ? change.id : change.record.id),
              change.version,
            ] as const,
          ],
    ),
  )
  return changes
    .filter(isCompared)
    .map(keyOf)
    .flatMap((key): Conflict[] => {
      const stored = current.get(keyText(key.type, key.id))?.record
      if (!stored) return [{ ...key, reason: 'deleted' }]
      if (stored.version === expected.get(keyText(key.type, key.id))) return []
      return [{ ...key, reason: 'changed', currentVersion: stored.version }]
    })
}

/** What a media record says of its file, which never changes. */
const FILE_FIELDS = ['fileId', 'format', 'size', 'width', 'height'] as const

/** The files the request starts and stops using, adding to `issues` what's wrong with them. */
function fileChanges(
  changes: readonly Change[],
  current: ReadonlyMap<string, TypedRecord>,
  issues: ValidationIssue[],
): FileChange[] {
  const files: FileChange[] = []
  changes.forEach((change, index) => {
    if (change.type !== 'media') return
    const path: Path = ['changes', index, 'record']
    if (change.action === 'create') {
      const { id, fileId, format, size } = change.record
      if (files.some((file) => file.fileId === fileId)) {
        issues.push({ path: [...path, 'fileId'], code: 'invalid_reference' })
      }
      files.push({ action: 'use', usedBy: { type: 'media', id }, fileId, format, size })
      return
    }
    const id = change.action === 'delete' ? change.id : change.record.id
    const stored = current.get(keyText('media', id))
    if (stored?.type !== 'media') return
    if (change.action === 'delete') {
      files.push({ action: 'release', usedBy: { type: 'media', id }, fileId: stored.record.fileId })
      return
    }
    for (const field of FILE_FIELDS) {
      if (change.record[field] !== stored.record[field]) {
        issues.push({ path: [...path, field], code: 'file_changed' })
      }
    }
  })
  return [...files, ...mainPhotoChanges(changes, current, files, issues)]
}

/**
 * The files of main photos the request starts and stops using. One that moves between two people,
 * as when they're merged or that's undone, is in use before and after, so nothing happens to it.
 */
function mainPhotoChanges(
  changes: readonly Change[],
  current: ReadonlyMap<string, TypedRecord>,
  mediaFiles: readonly FileChange[],
  issues: ValidationIssue[],
): FileChange[] {
  const before = new Map<string, { usedBy: RecordKey; photo: MainPhoto }>()
  for (const change of changes) {
    if (change.type !== 'person' || change.action === 'create') continue
    const usedBy = keyOf(change)
    const stored = current.get(keyText('person', usedBy.id))
    if (stored?.type !== 'person' || !stored.record.mainPhoto) continue
    before.set(stored.record.mainPhoto.fileId, { usedBy, photo: stored.record.mainPhoto })
  }

  const taken = new Set(mediaFiles.map(({ fileId }) => fileId))
  const after = new Set<string>()
  const files: FileChange[] = []
  changes.forEach((change, index) => {
    if (change.type !== 'person' || change.action === 'delete') return
    const { mainPhoto } = change.record
    if (!mainPhoto) return
    const { fileId, size } = mainPhoto
    const path: Path = ['changes', index, 'record', 'mainPhoto']
    if (taken.has(fileId) || after.has(fileId)) {
      issues.push({ path: [...path, 'fileId'], code: 'invalid_reference' })
    }
    after.add(fileId)
    const had = before.get(fileId)
    if (!had) files.push({ action: 'use', usedBy: keyOf(change), fileId, format: 'jpeg', size })
    else if (had.photo.size !== size) {
      issues.push({ path: [...path, 'size'], code: 'file_changed' })
    }
  })
  for (const [fileId, { usedBy }] of before) {
    if (!after.has(fileId)) files.push({ action: 'release', usedBy, fileId })
  }
  return files
}

/** The new links that would leave a photo or document linked to too many records. */
function linksOverLimit(
  changes: readonly Change[],
  links: readonly MediaLink[],
  stored: StoredRecords,
  requested: ReadonlySet<string>,
): MediaLink[] {
  const counts = new Map(links.map(({ mediaId }) => [mediaId, 0]))
  const count = (record: { media?: string[] | undefined }) => {
    for (const id of mediaOf(record)) {
      const found = counts.get(id)
      if (found !== undefined) counts.set(id, found + 1)
    }
  }
  // As the tree will be: what the request changes or deletes counts only as it leaves it.
  const left = (
    type: RecordType,
    records: readonly { id: string; media?: string[] | undefined }[],
  ) => records.filter(({ id }) => !requested.has(keyText(type, id)))
  left('person', stored.people).forEach(count)
  left('family', stored.families).forEach(count)
  left('source', stored.sources).forEach(count)
  for (const change of changes) {
    if (change.action !== 'delete' && change.type !== 'media') count(change.record)
  }
  return links.filter(({ mediaId }) => (counts.get(mediaId) ?? 0) > MAX_LINKS_PER_MEDIA)
}

export function planChanges(changes: readonly Change[], stored: StoredRecords): Plan {
  const requested = new Set(
    changes.map((change) =>
      keyText(change.type, change.action === 'delete' ? change.id : change.record.id),
    ),
  )
  const deletedPeople = deletedIds(changes, 'person')
  const deletedSources = deletedIds(changes, 'source')
  const deletedMedia = deletedIds(changes, 'media')
  const current = byKey(stored.current)

  // First, as what follows compares the request with these copies.
  const stale = staleRecords(changes, current)
  if (stale.length > 0) return { ok: false, conflicts: stale }

  const issues: ValidationIssue[] = []
  const files = fileChanges(changes, current, issues)
  const required = new Map<string, RecordKey>()

  /** A link from a requested record: to something deleted here, or to a record that must exist. */
  const link = (type: RecordType, id: string, path: Path) => {
    const deleted =
      type === 'person' ? deletedPeople : type === 'source' ? deletedSources : undefined
    if (deleted?.has(id)) {
      issues.push({ path, code: 'invalid_reference' })
    } else if (!requested.has(keyText(type, id))) {
      required.set(keyText(type, id), { type, id })
    }
  }

  changes.forEach((change, index) => {
    if (change.action === 'delete' || change.type === 'source' || change.type === 'media') return
    const path: Path = ['changes', index, 'record']
    if (change.type === 'family') {
      change.record.partners.forEach((id, at) => {
        link('person', id, [...path, 'partners', at])
      })
      change.record.children.forEach((child, at) => {
        link('person', child.personId, [...path, 'children', at, 'personId'])
      })
    }
    for (const [holder, holderPath] of citationLists(change.record)) {
      ;(holder.citations ?? []).forEach((citation, at) => {
        link('source', citation.sourceId, [...path, ...holderPath, 'citations', at, 'sourceId'])
      })
    }
  })

  const links = newMediaLinks(changes, current)
  for (const { mediaId, path } of links) {
    if (deletedMedia.has(mediaId)) issues.push({ path, code: 'invalid_reference' })
  }
  if (issues.length > 0) return { ok: false, issues }

  const inTree = new Set(stored.media.map(({ id }) => id))
  const missing = links.filter(
    ({ mediaId }) => !inTree.has(mediaId) && !requested.has(keyText('media', mediaId)),
  )
  if (missing.length > 0) {
    const ids = [...new Set(missing.map(({ mediaId }) => mediaId))]
    return { ok: false, conflicts: ids.map((id) => ({ type: 'media', id, reason: 'missing' })) }
  }
  const over = linksOverLimit(changes, links, stored, requested)
  if (over.length > 0) {
    return { ok: false, issues: over.map(({ path }) => ({ path, code: 'too_many_links' })) }
  }

  // Cascades: stored records the request doesn't name, changed to drop links to deleted ones.
  const cascaded: RecordWrite[] = []
  /** The record without what the request deletes, or undefined when it names none of it. */
  const stripped = <T extends Unversioned<Person> | Unversioned<Family>>(record: T) => {
    const uncited = withoutCitations(record, deletedSources)
    return withoutMedia(uncited ?? record, deletedMedia) ?? uncited
  }
  if (deletedSources.size > 0 || deletedMedia.size > 0) {
    for (const person of stored.people) {
      if (requested.has(keyText('person', person.id))) continue
      const record = stripped(unversioned(person))
      if (record)
        cascaded.push({ action: 'update', type: 'person', version: person.version, record })
    }
  }
  if (deletedPeople.size > 0 || deletedSources.size > 0 || deletedMedia.size > 0) {
    for (const family of stored.families) {
      if (requested.has(keyText('family', family.id))) continue
      const original = unversioned(family)
      const withoutDeleted = withoutPeople(original, deletedPeople)
      const record = stripped(withoutDeleted ?? original) ?? withoutDeleted
      if (!record) continue
      // Only losing its last person ends a family, not losing a photo or citation.
      cascaded.push(
        withoutDeleted && record.partners.length === 0 && record.children.length === 0
          ? { action: 'delete', type: 'family', id: family.id, version: family.version }
          : { action: 'update', type: 'family', version: family.version, record },
      )
    }
  }
  if (deletedMedia.size > 0) {
    for (const source of stored.sources) {
      if (requested.has(keyText('source', source.id))) continue
      const record = withoutMedia(unversioned(source), deletedMedia)
      if (record)
        cascaded.push({ action: 'update', type: 'source', version: source.version, record })
    }
  }

  return {
    ok: true,
    writes: [...changes, ...cascaded],
    requireExisting: [...required.values()],
    files,
    media: mediaChanges(changes, links, stored),
    pinned:
      deletedPeople.size > 0 ||
      deletedSources.size > 0 ||
      deletedMedia.size > 0 ||
      linksStoredMedia(changes, links),
  }
}
