import {
  undoRequest,
  type ChangesRequest,
  type Conflict,
  type HistoryEntryDetail,
  type LeftOut,
  type UndoRefusal,
} from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { ApiError } from '../api.ts'
import { isConflict, saveFailure } from '../people/failures.ts'
import { storeLink } from '../people/links.ts'
import { listOf } from '../people/relative-words.ts'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button } from '../ui.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { MissingRecords } from './MissingRecords.tsx'
import { putBack } from './put-back.ts'

const TOO_LARGE = "This change can't be undone, because it's too large."

const REFUSALS: Record<Exclude<UndoRefusal, 'summary'>, string> = {
  not_kept: "This change can't be undone, because not all its details were kept.",
  removed:
    "This change can't be undone, because some of its details were removed from the history.",
  too_large: TOO_LARGE,
  too_many: TOO_LARGE,
}

/** Why deleted photos and documents can't come back, given the files that have gone (#243). */
function lostFileWords({ changes }: ChangesRequest, lost: ReadonlySet<string>): string {
  const formats = changes.flatMap((change) =>
    change.action === 'create' && change.type === 'media' && lost.has(change.record.id)
      ? [change.record.format]
      : [],
  )
  const files =
    formats.length > 1
      ? 'the files of some photos or documents have gone'
      : `the ${formats[0] === 'pdf' ? 'document' : 'photo'}'s file has gone`
  return `This change can't be undone, because ${files}.`
}

/** What a record is called in a message, by its type and ID. */
type NameOf = (record: Pick<Conflict, 'type' | 'id'>) => string

/**
 * Undoing a whole change (#198), for owners and editors: a button, or why it can't be. The
 * changes are built from the entry's copies and pass the same checks as any edit (ADR 0014).
 */
export function UndoChange({
  detail,
  nameOf,
  lostFiles,
}: {
  detail: HistoryEntryDetail
  nameOf: NameOf
  /** The photos and documents it deleted whose files have gone; undefined until that's known. */
  lostFiles: ReadonlySet<string> | undefined
}) {
  const [open, setOpen] = useState(false)
  const undo = undoRequest(detail)
  if (!undo.ok) {
    return undo.reason === 'summary' ? null : <p className="text-quiet">{REFUSALS[undo.reason]}</p>
  }
  if (!lostFiles) return null
  if (lostFiles.size > 0) {
    return <p className="text-quiet">{lostFileWords(undo.request, lostFiles)}</p>
  }
  return (
    <>
      <div className="self-start">
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true)
          }}
        >
          Undo this change
        </Button>
      </div>
      {open && (
        <UndoDialog
          request={undo.request}
          nameOf={nameOf}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

function UndoDialog({
  request,
  nameOf,
  onClose,
}: {
  request: ChangesRequest
  nameOf: NameOf
  onClose: () => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const removed = request.changes.flatMap((change) =>
    change.action === 'delete' && change.type === 'person' ? [change.id] : [],
  )
  const returns = request.changes.some(
    (change) => change.action === 'create' && change.type === 'person',
  )

  const undo = useMutation({
    mutationFn: () => putBack(api, user.accessToken, treeId, request),
    onSuccess: async ({ saved: { entryId }, leftOut }) => {
      // The API removed the links to anyone deleted.
      for (const link of ['homePersonId', 'personId'] as const) {
        const linked = tree[link]
        if (linked != null && removed.includes(linked)) storeLink(queryClient, treeId, link, null)
      }
      // The tree first, so the new change's page names whoever is back.
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      if (entryId === undefined) {
        await navigate({ to: '/trees/$treeId/history', params: { treeId } })
      } else {
        await navigate({
          to: '/trees/$treeId/history/$entryId',
          params: { treeId, entryId },
          ...(isAnythingLeftOut(leftOut) && { state: { leftOut: { entryId, ...leftOut } } }),
        })
      }
    },
  })

  return (
    <ConfirmDialog
      title="Undo this change?"
      confirm="Undo this change"
      pending="Undoing…"
      isPending={undo.isPending}
      failure={
        undo.isError ? (
          <UndoFailure error={undo.error} request={request} nameOf={nameOf} />
        ) : undefined
      }
      onConfirm={() => {
        undo.mutate()
      }}
      onClose={onClose}
    >
      <p>
        Everything it changed goes back to how it was before. This is recorded in the history, so
        you can undo it too.
      </p>
      {removed.length > 0 && (
        <p>
          {removed.length === 1 ? 'The person' : 'The people'} it added will be deleted, and will
          leave any families they&apos;ve joined since.
        </p>
      )}
      {returns && (
        <p>
          Anyone deleted comes back with their family links, but not as the tree&apos;s home person
          or as &ldquo;This is me&rdquo;. Set those again if you need them.
        </p>
      )}
    </ConfirmDialog>
  )
}

const isAnythingLeftOut = ({ media, mainPhotos }: LeftOut) => media + mainPhotos > 0

function UndoFailure({
  error,
  request,
  nameOf,
}: {
  error: Error
  request: ChangesRequest
  nameOf: NameOf
}) {
  if (isConflict(error) && error instanceof ApiError) {
    const lost = error.conflicts.flatMap(({ type, id, reason }) =>
      type === 'media' && reason === 'file_missing' ? [id] : [],
    )
    if (lost.length > 0) return lostFileWords(request, new Set(lost))
    const since = error.conflicts.filter((conflict) => conflict.reason !== 'missing')
    if (since.length > 0) {
      return `This change can't be undone, because these have changed since: ${listOf(since.map(nameOf))}.`
    }
    if (error.conflicts.length > 0) {
      return <MissingRecords what="This change" missing={error.conflicts} />
    }
    return 'The tree was changed just now. Please try again.'
  }
  if (error instanceof ApiError && error.status === 413) {
    return 'This change is too large to undo at once.'
  }
  return saveFailure(error, {
    forbidden: 'You can no longer change this tree.',
    otherwise: "We couldn't undo this change. Please try again.",
  })
}
