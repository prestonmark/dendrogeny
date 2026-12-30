import type { Me, TreeSummary } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { graphKey, meKey, useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, PILL } from '../ui.tsx'
import { DIALOG, memberFailure, membersKey, useMembers } from './members.ts'

/**
 * A native modal dialog for leaving the tree (#119), which any member may do. An owner can't
 * leave the tree without an owner, so their dialog checks the members first; the API checks
 * again. Leaving their only tree deletes their account, so they're signed out.
 */
export function LeaveDialog({ tree, onClose }: { tree: TreeSummary; onClose: () => void }) {
  const { api } = useServices()
  const { user, signOut } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const me = useMe()
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [failure, setFailure] = useState<string>()
  const { treeId, name } = tree
  const isOwner = tree.role === 'owner'
  const members = useMembers(treeId, isOwner)
  const onlyTree = (me.data?.trees ?? []).every((each) => each.treeId === treeId)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  const others = members.data?.filter((member) => member.userId !== me.data?.userId)
  const blocked: 'only member' | 'only owner' | undefined =
    !isOwner || others === undefined
      ? undefined
      : others.length === 0
        ? 'only member'
        : others.some((member) => member.role === 'owner')
          ? undefined
          : 'only owner'

  const leave = useMutation({
    mutationFn: () => api.leaveTree(user.accessToken, treeId),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async () => {
      // They're in no tree now, so their account has gone (ADR 0012).
      if (onlyTree) {
        signOut({ goodbye: true })
        return
      }
      // Leave the tree first, so its pages don't show it missing on the way out.
      await navigate({ to: '/', state: { leftTreeName: name } })
      queryClient.setQueryData<Me>(
        meKey,
        (old) => old && { ...old, trees: old.trees.filter((each) => each.treeId !== treeId) },
      )
      queryClient.removeQueries({ queryKey: graphKey(treeId) })
      queryClient.removeQueries({ queryKey: membersKey(treeId) })
      void queryClient.invalidateQueries({ queryKey: meKey })
    },
    onError: (error) => {
      setFailure(
        memberFailure(error, {
          codes: {
            last_owner: `You're now the only owner of ${name}, so you can't leave. Make someone else an owner first.`,
          },
          otherwise: "We couldn't take you out of the tree. Please try again.",
        }),
      )
    },
  })

  const close = () => {
    dialog.current?.close()
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (leave.isPending) event.preventDefault()
      }}
      className={DIALOG}
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold">
          Leave {name}?
        </h2>
        {blocked === 'only member' ? (
          <p>
            You&apos;re the only member of {name}. To leave it, delete the tree from Manage this
            tree.
          </p>
        ) : blocked === 'only owner' ? (
          <>
            <p>
              You&apos;re the only owner of {name}. Make someone else an owner on the Members page
              before you leave.
            </p>
            <Link
              to="/trees/$treeId/members"
              params={{ treeId }}
              onClick={close}
              className={`self-start ${PILL}`}
            >
              Members page
            </Link>
          </>
        ) : (
          <>
            <p>
              You&apos;ll no longer see {name} or anything in it. An owner can invite you again.
            </p>
            {onlyTree && (
              <p>
                It&apos;s the only tree you&apos;re in, so your account will be deleted and
                you&apos;ll be signed out.
              </p>
            )}
          </>
        )}
        {isOwner && members.isPending && <Loading>Checking the tree&apos;s owners…</Loading>}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          {blocked === undefined && !(isOwner && members.isPending) && (
            <Button
              variant="danger"
              disabled={leave.isPending}
              onClick={() => {
                leave.mutate()
              }}
            >
              {leave.isPending ? 'Leaving…' : `Leave ${name}`}
            </Button>
          )}
          <Button variant="secondary" disabled={leave.isPending} onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}
