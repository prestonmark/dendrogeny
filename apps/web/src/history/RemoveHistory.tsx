import type { RecordType } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { saveFailure } from '../people/failures.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button } from '../ui.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'

/** What a page says in place of details an owner has removed. */
export const REMOVED = 'These details were removed from the history.'

/**
 * Removing everything the history kept of one record (#211), for owners: a button, then a
 * dialog saying what goes and what stays. A person's is on their history page; families and
 * sources have no page, so theirs is on the pages of the changes to them.
 */
export function RemoveHistory({
  type,
  id,
  name,
  label,
  inTree,
  onRemoved,
}: {
  type: RecordType
  id: string
  /** Whose history it is, within a sentence. */
  name: string
  /** The button's full name, where a page may have several. */
  label?: string
  /** Whether the record is known to be in the tree still. */
  inTree: boolean
  onRemoved?: () => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)

  const remove = useMutation({
    mutationFn: () => api.removeRecordHistory(user.accessToken, treeId, type, id),
    onSuccess: async () => {
      // Any page that showed the details: the changes to the record, and its own history.
      await Promise.all(
        ['history-entry', 'person-history', 'missing-record'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, treeId] }),
        ),
      )
      setOpen(false)
      onRemoved?.()
    },
  })

  return (
    <>
      <div className="self-start">
        <Button
          variant="secondary"
          {...(label !== undefined && { 'aria-label': label })}
          onClick={() => {
            remove.reset()
            setOpen(true)
          }}
        >
          Remove this history
        </Button>
      </div>
      {open && (
        <ConfirmDialog
          title="Remove this history?"
          confirm="Remove this history"
          pending="Removing…"
          variant="danger"
          isPending={remove.isPending}
          failure={
            remove.isError
              ? saveFailure(remove.error, {
                  forbidden: 'Only an owner can remove history from this tree.',
                  otherwise: "We couldn't remove all of this history. Please try again.",
                })
              : undefined
          }
          onConfirm={() => {
            remove.mutate()
          }}
          onClose={() => {
            setOpen(false)
          }}
        >
          <p>
            Every change to {name} loses its details, for every member. The history still shows who
            made each change, and when.
          </p>
          {/* It's only kept to put back what was deleted, which can't be done after this (#243). */}
          {type === 'media' && !inTree && <p>Its file is deleted too, straight away.</p>}
          <p>
            This can&apos;t be undone. You also won&apos;t be able to undo those changes, or restore
            an earlier version. Backups keep the details for up to 35 days.
          </p>
          {inTree && (
            <p>
              {type === 'person'
                ? 'Their details in the tree stay as they are. To remove those too, delete them from the tree first, as later changes keep a copy of what they changed.'
                : 'Its details in the tree stay as they are. To remove any of those too, edit them in the tree first, as later changes keep a copy of what they changed.'}
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  )
}
