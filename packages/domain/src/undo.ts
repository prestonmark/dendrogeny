import type { Conflict } from './api.ts'
import { MAX_CHANGES, type Change, type ChangesRequest } from './changes.ts'
import type { HistoryEntryDetail } from './history.ts'
import type { Family, Media, Person, RecordType, Source } from './records.ts'

/**
 * The changes that put things back from a tree's history (ADR 0014, #198). They go through the
 * changes endpoint like any edit, so its version and reference checks apply unchanged. Pure, so
 * the web app and the tests build the same requests.
 */

type AnyRecord = Person | Family | Source | Media

/**
 * Why a change can't be undone: it changed no records, the history lacks some of its copies,
 * some were removed, they're too large to read together, or it needs more changes than one request holds.
 */
export type UndoRefusal = 'summary' | 'not_kept' | 'removed' | 'too_large' | 'too_many'

export type Undo = { ok: true; request: ChangesRequest } | { ok: false; reason: UndoRefusal }

/** What the record is now: at a version, or deleted at one. */
export type RestoreFrom = { version: number } | { deletedVersion: number }

/** The change that makes a copy the record's next version. */
function putBack(type: RecordType, copy: AnyRecord, from: RestoreFrom): Change {
  const record: Partial<AnyRecord> = { ...copy }
  delete record.version
  // The copy is of this type: the history's schemas pair them.
  return (
    'version' in from
      ? { action: 'update', type, version: from.version, record }
      : { action: 'create', type, deletedVersion: from.deletedVersion, record }
  ) as Change
}

/**
 * Undoes an entry: each record it created is deleted, updated is put back, and deleted is made
 * again, the server's cascades included. Each change names the version the entry left, so a
 * record changed since is refused as a conflict.
 */
export function undoRequest(detail: HistoryEntryDetail): Undo {
  if (detail.kind !== 'edit') return { ok: false, reason: 'summary' }
  if (detail.records.length > MAX_CHANGES) return { ok: false, reason: 'too_many' }

  const copies = new Map(detail.copies.map((copy) => [`${copy.type}#${copy.id}`, copy]))
  const changes: Change[] = []
  for (const { type, id, action, version } of detail.records) {
    const copy = copies.get(`${type}#${id}`)
    if (!copy) return { ok: false, reason: 'not_kept' }
    if ('unavailable' in copy) return { ok: false, reason: copy.unavailable }
    if (action === 'create') {
      changes.push({ action: 'delete', type, id, version })
      continue
    }
    if (!copy.before) return { ok: false, reason: 'not_kept' }
    changes.push(
      putBack(type, copy.before, action === 'update' ? { version } : { deletedVersion: version }),
    )
  }
  return { ok: true, request: { changes, about: { kind: 'undo', entryId: detail.entryId } } }
}

/** How many photos and documents, and people's main photos, something came back without. */
export interface LeftOut {
  media: number
  mainPhotos: number
}

/**
 * The same request without photos that no longer exist (ADR 0015): links to photos and documents
 * deleted since, and main photos whose files have gone, which they do 30 days after they're
 * replaced or removed. Undefined unless that's all that stopped it. Undoing an edit never leaves
 * out a link, as putting links back may be all it does.
 */
export function withoutLostPhotos(
  request: ChangesRequest,
  conflicts: readonly Conflict[],
): { request: ChangesRequest; leftOut: LeftOut } | undefined {
  const idsOf = (type: RecordType, reason: Conflict['reason']) =>
    new Set(
      conflicts.flatMap((each) => (each.type === type && each.reason === reason ? each.id : [])),
    )
  const media = idsOf('media', 'missing')
  const mainPhotos = idsOf('person', 'file_missing')
  if (conflicts.length === 0 || media.size + mainPhotos.size < conflicts.length) return undefined

  const isGone = (change: Change) =>
    change.action !== 'delete' &&
    change.type !== 'media' &&
    (change.record.media ?? []).some((id) => media.has(id))
  if (
    request.about?.kind !== 'restore' &&
    request.changes.some((change) => change.action === 'update' && isGone(change))
  ) {
    return undefined
  }

  const changes = request.changes.map((change): Change => {
    if (change.action === 'delete' || change.type === 'media') return change
    const record = { ...change.record }
    if (isGone(change)) {
      const kept = (record.media ?? []).filter((id) => !media.has(id))
      if (kept.length > 0) record.media = kept
      else delete record.media
    }
    if ('mainPhoto' in record && mainPhotos.has(record.id)) delete record.mainPhoto
    // Still of the type the change says.
    return { ...change, record } as Change
  })
  return {
    request: { ...request, changes },
    leftOut: { media: media.size, mainPhotos: mainPhotos.size },
  }
}

/** Makes a copy an entry holds the record's current version, whatever has changed since. */
export function restoreRequest(
  entryId: string,
  type: RecordType,
  copy: AnyRecord,
  from: RestoreFrom,
): ChangesRequest {
  return {
    changes: [putBack(type, copy, from)],
    about: { kind: 'restore', entryId, type, id: copy.id },
  }
}
