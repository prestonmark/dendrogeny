import type { Conflict, RecordHistoryPage } from '@dendrogeny/domain'
import { useQueries } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Fragment, useEffect, useId, useRef, type ReactNode } from 'react'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, LINK } from '../ui.tsx'
import { copiedPersonName } from './record-lookup.ts'

/** Asks before undoing a change or restoring a version (#198), in a native modal dialog. */
export function PutBackDialog({
  title,
  confirm,
  pending,
  isPending,
  disabled = false,
  failure,
  onConfirm,
  onClose,
  children,
}: {
  title: string
  confirm: string
  /** The confirming button's words while it's under way. */
  pending: string
  isPending: boolean
  disabled?: boolean
  failure: ReactNode
  onConfirm: () => void
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (isPending) event.preventDefault()
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80"
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold">
          {title}
        </h2>
        {children}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button disabled={disabled || isPending} onClick={onConfirm}>
            {isPending ? pending : confirm}
          </Button>
          <Button
            variant="secondary"
            disabled={isPending}
            onClick={() => {
              dialog.current?.close()
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}

/**
 * Says which records a change needs that are no longer in the tree: each by its name in its
 * latest copy, linked to the change that deleted it, where it can be put back.
 */
export function MissingRecords({ what, missing }: { what: string; missing: readonly Conflict[] }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const histories = useQueries({
    queries: missing.map(({ type, id }) => ({
      queryKey: ['missing-record', treeId, type, id],
      queryFn: () =>
        type === 'source'
          ? api.fetchSourceHistory(user.accessToken, treeId, id)
          : api.fetchPersonHistory(user.accessToken, treeId, id),
      staleTime: 0,
    })),
  })
  return (
    <>
      {`${what} needs records no longer in the tree: `}
      {missing.map((record, index) => (
        <Fragment key={`${record.type}-${record.id}`}>
          {index > 0 && (index === missing.length - 1 ? ' and ' : ', ')}
          <MissingRecord treeId={treeId} record={record} history={histories[index]?.data} />
        </Fragment>
      ))}
      . Put them back first, then try again.
    </>
  )
}

function MissingRecord({
  treeId,
  record,
  history,
}: {
  treeId: string
  record: Conflict
  history: RecordHistoryPage | undefined
}) {
  const latest = history?.changes[0]
  const copy = latest?.after ?? latest?.before
  let name = `a ${record.type} no longer in the tree`
  if (copy && 'names' in copy) name = copiedPersonName(copy.names)
  if (copy && 'title' in copy) name = copy.title
  // A clear deletes without a change of its own, so there may be nothing to undo.
  if (!latest || latest.after) return name
  return (
    <Link
      to="/trees/$treeId/history/$entryId"
      params={{ treeId, entryId: latest.entry.entryId }}
      className={LINK}
    >
      {name}
    </Link>
  )
}
