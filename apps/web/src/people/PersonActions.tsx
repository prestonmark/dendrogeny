import { hasAtLeastRole } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { MENU_ITEM, MenuButton } from '../shell/MenuButton.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, LINK, PILL, SESSION_ENDED } from '../ui.tsx'
import { DeletePersonDialog } from './DeletePerson.tsx'
import { BUSY } from './failures.ts'
import { storeLink, type LinkField } from './links.ts'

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

/** Where focus goes once a change shows: the line under the name, or the More button. */
type FocusTarget = 'status' | 'more'

/**
 * A short row of Show in tree, How are we related? and, for editors and owners, Edit, then a
 * More menu (#176) holding This is me or This isn't me, for the owner Make home person, for
 * editors and owners Family links and Merge with… (#201), for everyone History (#214) and, set apart at the end for
 * editors and owners, Delete. "This is you" and
 * "This is the tree's home person" show under the name; saying who you are can be undone at
 * once, back to whoever you said before.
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
  const [deleting, setDeleting] = useState(false)
  /** Set by a change, and used once the page shows it. */
  const focusNext = useRef<FocusTarget>(undefined)
  const moreButton = useRef<HTMLButtonElement>(null)
  const status = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const target = focusNext.current
    if (target === undefined) return
    const element = target === 'status' ? status.current : moreButton.current
    if (!element) return
    focusNext.current = undefined
    element.focus()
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
      focusNext.current = 'status'
    },
    onError: (error) => {
      setFailure(failureMessage(error))
    },
  })

  const isMe = tree.personId === personId
  const isHome = tree.homePersonId === personId
  const canEdit = hasAtLeastRole(tree.role, 'editor')
  const busy = mine.isPending || home.isPending

  const linkMe = (
    target: string | null,
    nextUndo: string | null | undefined,
    then: FocusTarget,
  ) => {
    mine.mutate(target, {
      onSuccess: () => {
        focusNext.current = then
        setUndoTo(nextUndo)
      },
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {(isMe || isHome) && (
        <div ref={status} role="status" tabIndex={-1} className="text-ink focus:outline-none">
          {isMe && (
            <p className="flex flex-wrap items-center gap-x-3">
              <span>This is you.</span>
              {undoTo !== undefined && (
                <button
                  type="button"
                  disabled={busy}
                  className={`inline-flex min-h-11 items-center ${LINK} disabled:cursor-not-allowed disabled:opacity-50`}
                  onClick={() => {
                    linkMe(undoTo, undefined, 'more')
                  }}
                >
                  Undo
                </button>
              )}
            </p>
          )}
          {isHome && <p>This is the tree&apos;s home person.</p>}
        </div>
      )}
      <div data-actions-row className="flex flex-wrap gap-2">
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
        {canEdit && (
          <Link
            to="/trees/$treeId/people/$personId/edit"
            params={{ treeId, personId }}
            className={PILL}
          >
            Edit
          </Link>
        )}
        <MenuButton label="More" listLabel="More actions" buttonRef={moreButton}>
          {(close) => (
            <>
              <li>
                {isMe ? (
                  <button
                    type="button"
                    disabled={busy}
                    className={MENU_ITEM}
                    onClick={() => {
                      close()
                      linkMe(null, undefined, 'more')
                    }}
                  >
                    This isn&apos;t me
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className={MENU_ITEM}
                    onClick={() => {
                      close()
                      linkMe(personId, tree.personId ?? null, 'status')
                    }}
                  >
                    This is me
                  </button>
                )}
              </li>
              {tree.role === 'owner' && !isHome && (
                <li>
                  <button
                    type="button"
                    disabled={busy}
                    className={MENU_ITEM}
                    onClick={() => {
                      close()
                      home.mutate()
                    }}
                  >
                    Make home person
                  </button>
                </li>
              )}
              {canEdit && (
                <li>
                  <Link
                    to="/trees/$treeId/people/$personId/family"
                    params={{ treeId, personId }}
                    onClick={close}
                    className={MENU_ITEM}
                  >
                    Family links
                  </Link>
                </li>
              )}
              {canEdit && (
                <li>
                  <Link
                    to="/trees/$treeId/people/$personId/merge"
                    params={{ treeId, personId }}
                    onClick={close}
                    className={MENU_ITEM}
                  >
                    Merge with…
                  </Link>
                </li>
              )}
              <li>
                <Link
                  to="/trees/$treeId/people/$personId/history"
                  params={{ treeId, personId }}
                  onClick={close}
                  className={MENU_ITEM}
                >
                  History
                </Link>
              </li>
              {canEdit && (
                <li data-apart className="mt-1.5 border-t border-line pt-1.5">
                  <button
                    type="button"
                    className={MENU_ITEM}
                    onClick={() => {
                      close()
                      setDeleting(true)
                    }}
                  >
                    Delete
                  </button>
                </li>
              )}
            </>
          )}
        </MenuButton>
      </div>
      {failure !== undefined && <Alert>{failure}</Alert>}
      {deleting && (
        <DeletePersonDialog
          personId={personId}
          onClose={() => {
            setDeleting(false)
            moreButton.current?.focus()
          }}
        />
      )}
    </div>
  )
}
