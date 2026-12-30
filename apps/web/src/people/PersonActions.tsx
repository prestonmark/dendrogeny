import { hasAtLeastRole, RELATIVE_KINDS, type RelativeKind } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { AcornMark } from '../brand/Marks.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, PILL, SESSION_ENDED } from '../ui.tsx'
import { DeletePerson } from './DeletePerson.tsx'
import { BUSY } from './failures.ts'
import { storeLink, type LinkField } from './links.ts'

const ADD_LABELS: Record<RelativeKind, string> = {
  parent: 'Add a parent',
  partner: 'Add a partner',
  child: 'Add a child',
  sibling: 'Add a brother or sister',
}

const FAILURES: Record<string, string> = {
  ...BUSY,
  invalid_reference: 'This person is no longer in the tree.',
}

export function failureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    const known = error.code === undefined ? undefined : FAILURES[error.code]
    if (known !== undefined) return known
  }
  return "We couldn't save that. Please try again."
}

/**
 * Show in tree, How are we related?, This is me, for the owner Make home person, and for
 * editors and owners Edit and Delete. Saying who you are can be undone at once, back to
 * whoever you said before.
 */
export function PersonActions({ personId }: { personId: string }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const queryClient = useQueryClient()
  const { treeId } = tree

  /** Who "Undo" links you back to, or undefined when there's nothing to undo. */
  const [undoTo, setUndoTo] = useState<string | null>()
  const [failure, setFailure] = useState<string>()
  /** After a change, focus goes to the button that replaced the one pressed. */
  const moveFocus = useRef(false)
  const meButton = useRef<HTMLButtonElement>(null)
  const status = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    meButton.current?.focus()
  })

  const store = (link: LinkField, linked: string | null) => {
    storeLink(queryClient, treeId, link, linked)
  }

  const mine = useMutation({
    mutationFn: (target: string | null) => api.setMyPerson(user.accessToken, treeId, target),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: (link) => {
      store('personId', link.personId)
    },
    onError: (error) => {
      setFailure(failureMessage(error))
    },
  })

  const home = useMutation({
    mutationFn: () => api.setHomePerson(user.accessToken, treeId, personId),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: (link) => {
      store('homePersonId', link.personId)
      status.current?.focus()
    },
    onError: (error) => {
      setFailure(failureMessage(error))
    },
  })

  const isMe = tree.personId === personId
  const isHome = tree.homePersonId === personId
  const busy = mine.isPending || home.isPending

  const linkMe = (target: string | null, nextUndo: string | null | undefined) => {
    mine.mutate(target, {
      onSuccess: () => {
        moveFocus.current = true
        setUndoTo(nextUndo)
      },
    })
  }

  const messages = [
    ...(isMe ? ['This is you.'] : []),
    ...(isHome ? ["This is the tree's home person."] : []),
  ]

  return (
    <div className="flex flex-col gap-3">
      {messages.length > 0 && (
        <div ref={status} role="status" tabIndex={-1} className="text-ink focus:outline-none">
          {messages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/trees/$treeId"
          params={{ treeId }}
          search={{ person: personId }}
          className={PILL}
        >
          Show in tree
        </Link>
        {!isMe && (
          <Link
            to="/trees/$treeId/relationship"
            params={{ treeId }}
            search={{ a: tree.personId, b: personId }}
            className={PILL}
          >
            How are we related?
          </Link>
        )}
        {!isMe ? (
          <button
            ref={meButton}
            type="button"
            disabled={busy}
            className={PILL}
            onClick={() => {
              linkMe(personId, tree.personId ?? null)
            }}
          >
            This is me
          </button>
        ) : undoTo !== undefined ? (
          <button
            ref={meButton}
            type="button"
            disabled={busy}
            className={PILL}
            onClick={() => {
              linkMe(undoTo, undefined)
            }}
          >
            Undo
          </button>
        ) : (
          <button
            ref={meButton}
            type="button"
            disabled={busy}
            className={PILL}
            onClick={() => {
              linkMe(null, undefined)
            }}
          >
            This isn&apos;t me
          </button>
        )}
        {tree.role === 'owner' && !isHome && (
          <button
            type="button"
            disabled={busy}
            className={PILL}
            onClick={() => {
              home.mutate()
            }}
          >
            Make home person
          </button>
        )}
        {hasAtLeastRole(tree.role, 'editor') && (
          <>
            <Link
              to="/trees/$treeId/people/$personId/edit"
              params={{ treeId, personId }}
              className={PILL}
            >
              Edit
            </Link>
            <Link
              to="/trees/$treeId/people/$personId/family"
              params={{ treeId, personId }}
              className={PILL}
            >
              Family links
            </Link>
            <DeletePerson personId={personId} />
          </>
        )}
      </div>
      {hasAtLeastRole(tree.role, 'editor') && (
        <div role="group" aria-label="Add a relative" className="flex flex-wrap gap-2">
          {RELATIVE_KINDS.map((kind) => (
            <Link
              key={kind}
              to="/trees/$treeId/people/new"
              params={{ treeId }}
              search={{ of: personId, as: kind }}
              className={`gap-2 ${PILL}`}
            >
              <AcornMark size={18} className="shrink-0 text-accent" />
              {ADD_LABELS[kind]}
            </Link>
          ))}
        </div>
      )}
      {failure !== undefined && <Alert>{failure}</Alert>}
    </div>
  )
}
