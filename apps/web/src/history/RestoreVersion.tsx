import { restoreRequest, type LeftOut, type Person, type RestoreFrom } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ApiError } from '../api.ts'
import { isConflict, saveFailure } from '../people/failures.ts'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { MissingRecords } from './MissingRecords.tsx'
import { putBack } from './put-back.ts'

/** A version of a person to restore, and the entry that holds it. */
export interface PersonVersion {
  entryId: string
  copy: Person
}

/**
 * Asks, then makes an earlier version of a person the current one (#198). Someone deleted is
 * made again, without their family links: undoing the deletion puts those back too.
 */
export function RestoreDialog({
  version,
  name,
  from,
  deletedBy,
  onRestored,
  onClose,
}: {
  version: PersonVersion
  name: string
  /** The person as they are now; undefined while that's being read. */
  from: RestoreFrom | undefined
  /** The entry that deleted them, if one did. */
  deletedBy: string | undefined
  /** Told what it came back without, as that no longer exists (#243). */
  onRestored: (leftOut: LeftOut) => void
  onClose: () => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const queryClient = useQueryClient()

  const restore = useMutation({
    mutationFn: (current: RestoreFrom) =>
      putBack(
        api,
        user.accessToken,
        treeId,
        restoreRequest(version.entryId, 'person', version.copy, current),
      ),
    onSuccess: async ({ leftOut }) => {
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      onRestored(leftOut)
    },
    onError: (error) => {
      if (!isConflict(error)) return
      // Their current version, for trying again, and what changed.
      void queryClient.invalidateQueries({ queryKey: graphKey(treeId) })
      void queryClient.invalidateQueries({ queryKey: ['person', treeId, version.copy.id] })
      void queryClient.invalidateQueries({ queryKey: ['person-history', treeId, version.copy.id] })
    },
  })

  return (
    <ConfirmDialog
      title="Restore this version?"
      confirm="Restore this version"
      pending="Restoring…"
      isPending={restore.isPending}
      disabled={from === undefined}
      failure={restore.isError ? <RestoreFailure error={restore.error} /> : undefined}
      onConfirm={() => {
        if (from) restore.mutate(from)
      }}
      onClose={onClose}
    >
      {from && 'deletedVersion' in from ? (
        <p>
          {name} comes back to the tree as they were in this version, but without their family
          links.
          {deletedBy !== undefined && (
            <>
              {' '}
              To put those back too, undo{' '}
              <Link
                to="/trees/$treeId/history/$entryId"
                params={{ treeId, entryId: deletedBy }}
                className={LINK}
              >
                the change that deleted them
              </Link>{' '}
              instead.
            </>
          )}
        </p>
      ) : (
        <p>
          The details of {name} go back to how they were in this version. Their family links stay as
          they are.
        </p>
      )}
      <p>This is recorded in the history, so you can undo it.</p>
    </ConfirmDialog>
  )
}

function RestoreFailure({ error }: { error: Error }) {
  if (isConflict(error) && error instanceof ApiError) {
    const { conflicts } = error
    if (conflicts.length > 0 && conflicts.every((conflict) => conflict.reason === 'missing')) {
      return <MissingRecords what="This version" missing={conflicts} />
    }
    return 'Someone else changed this person just now. Check their history, then restore the version again if you still want to.'
  }
  return saveFailure(error, {
    forbidden: 'You can no longer change this tree.',
    otherwise: "We couldn't restore this version. Please try again.",
  })
}
