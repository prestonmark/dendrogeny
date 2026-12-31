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
