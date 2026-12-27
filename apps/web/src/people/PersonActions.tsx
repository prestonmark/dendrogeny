import type { Me, TreeSummary } from '@dendrogeny/domain'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { meKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, SESSION_ENDED } from '../ui.tsx'

/** A small pill, for the person page's links and buttons, which wrap on a phone. */
const ACTION =
  'inline-flex min-h-11 items-center rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50'

const FAILURES: Record<string, string> = {
  import_in_progress: 'The tree is busy with an import. Try again when it has finished.',
  clear_in_progress: 'The tree is being cleared. Try again when it has finished.',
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

type LinkField = 'personId' | 'homePersonId'

/** Keeps a new link in the cached memberships, so every page sees it at once. */
export function storeLink(
  queryClient: QueryClient,
  treeId: string,
  link: LinkField,
  personId: string | null,
): void {
  queryClient.setQueryData<Me>(
    meKey,
    (me) =>
      me && {
        ...me,
        trees: me.trees.map((each) =>
          each.treeId === treeId ? relinked(each, link, personId) : each,
        ),
      },
  )
}

/** The membership with one of its links set, or left out when cleared. */
function relinked(tree: TreeSummary, link: LinkField, personId: string | null): TreeSummary {
  const links = { homePersonId: tree.homePersonId, personId: tree.personId, [link]: personId }
  return {
    treeId: tree.treeId,
    name: tree.name,
    role: tree.role,
    ...(links.homePersonId && { homePersonId: links.homePersonId }),
    ...(links.personId && { personId: links.personId }),
  }
}

/**
 * Show in tree, How are we related?, This is me and, for the owner, Make home person. Saying
 * who you are can be undone at once, back to whoever you said before.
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
          className={ACTION}
        >
          Show in tree
        </Link>
        {!isMe && (
          <Link
            to="/trees/$treeId/relationship"
            params={{ treeId }}
            search={{ a: tree.personId, b: personId }}
            className={ACTION}
          >
            How are we related?
          </Link>
        )}
        {!isMe ? (
          <button
            ref={meButton}
            type="button"
            disabled={busy}
            className={ACTION}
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
            className={ACTION}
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
            className={ACTION}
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
            className={ACTION}
            onClick={() => {
              home.mutate()
            }}
          >
            Make home person
          </button>
        )}
      </div>
      {failure !== undefined && <Alert>{failure}</Alert>}
    </div>
  )
}
