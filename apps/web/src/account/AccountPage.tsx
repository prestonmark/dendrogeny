import type { TreeSummary } from '@dendrogeny/domain'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { DIALOG } from '../members/members.ts'
import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { NameSection } from './NameSection.tsx'
import { Alert, Button, CARD, FIELD, LABEL, LINK, SESSION_ENDED } from '../ui.tsx'

const deletionPlanKey = ['account-deletion'] as const

/** Shown after the trees changed since the plan loaded, once it's loaded again. */
const TREES_CHANGED = 'Your trees have changed since this page loaded. Check them again below.'

/** An admin's account can't be deleted through the API (#143). */
const ADMIN_ACCOUNT =
  "An admin's account can't be deleted here. Stop being an admin first, with pnpm admin --remove."

const isAdminAccount = (error: unknown) =>
  error instanceof ApiError && error.code === 'admin_account'

/** Codes that mean the plan the page showed is out of date. */
const STALE = new Set(['last_owner', 'confirmation_mismatch'])

function deleteFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (isAdminAccount(error)) return ADMIN_ACCOUNT
    if (error.code === 'import_in_progress' || error.code === 'clear_in_progress') {
      return 'A tree that would be deleted is busy with an import or clear. Try again once it has finished.'
    }
    if (error.code === 'clone_in_progress') {
      return 'A tree that would be deleted is still being copied. Try again once it has finished.'
    }
  }
  return "We couldn't delete your account. Please try again."
}

/**
 * The signed-in person's own page (#121): who they're signed in as, their name (#171), and
 * deleting their account. The API says what deleting would do to each tree; the page only shows it.
 */
export function AccountPage() {
  usePageTitle('Your account')
  const { api } = useServices()
  const { user } = useSession()
  const me = useMe()
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState<string>()
  const plan = useQuery({
    queryKey: deletionPlanKey,
    queryFn: () => api.fetchAccountDeletion(user.accessToken),
  })

  const trees = new Map((me.data?.trees ?? []).map((tree) => [tree.treeId, tree]))
  const treesOf = (ids: string[]): TreeSummary[] =>
    ids.map((treeId) => trees.get(treeId) ?? { treeId, name: 'A tree', role: 'viewer' })

  return (
    <SitePage>
      <PageHeading>Your account</PageHeading>
      {user.email !== undefined && <p className="text-ink">Signed in as {user.email}</p>}
      {me.data && <NameSection current={me.data.name} />}
      <section aria-labelledby="delete-account" className={CARD}>
        <h2 id="delete-account" className="text-xl font-semibold">
          Delete my account
        </h2>
        <p className="text-quiet">
          Deleting your account takes you out of every tree and signs you out. It can&apos;t be
          undone, but an owner can invite you again.
        </p>
        {notice !== undefined && <Alert>{notice}</Alert>}
        {plan.isPending ? (
          <Loading>Checking your trees…</Loading>
        ) : plan.isError && isAdminAccount(plan.error) ? (
          <p className="text-ink">{ADMIN_ACCOUNT}</p>
        ) : plan.isError ? (
          <>
            <Alert>
              {plan.error instanceof ApiError && plan.error.status === 401
                ? SESSION_ENDED
                : "We couldn't check your trees. Please try again."}
            </Alert>
            <Button
              variant="secondary"
              onClick={() => {
                void plan.refetch()
              }}
            >
              Try again
            </Button>
          </>
        ) : plan.data.lastOwnerOf.length > 0 ? (
          <>
            <p className="text-ink">
              You&apos;re the only owner of a tree that has other members. Make someone else an
              owner, or remove the other members, before you delete your account.
            </p>
            <ul aria-label="Trees you need to hand over" className="flex flex-col gap-2">
              {treesOf(plan.data.lastOwnerOf).map((tree) => (
                <li key={tree.treeId}>
                  <Link
                    to="/trees/$treeId/members"
                    params={{ treeId: tree.treeId }}
                    className={LINK}
                  >
                    Members of {tree.name}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Button
            variant="danger"
            onClick={() => {
              setNotice(undefined)
              setDeleting(true)
            }}
          >
            Delete my account
          </Button>
        )}
      </section>
      {deleting && plan.data && (
        <DeleteDialog
          leaving={treesOf(plan.data.treesToLeave)}
          deleted={treesOf(plan.data.treesToDelete)}
          onStale={() => {
            setDeleting(false)
            setNotice(TREES_CHANGED)
            void plan.refetch()
          }}
          onClose={() => {
            setDeleting(false)
          }}
        />
      )}
    </SitePage>
  )
}

/** The trees the account's deletion leaves and deletes, with each deleted tree's name to type. */
function DeleteDialog({
  leaving,
  deleted,
  onStale,
  onClose,
}: {
  leaving: TreeSummary[]
  deleted: TreeSummary[]
  /** The trees changed since the plan loaded, so it must be checked again. */
  onStale: () => void
  onClose: () => void
}) {
  const { api } = useServices()
  const { user, signOut } = useSession()
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const fieldId = useId()
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState<string>()

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // Exactly the name: no trimming or folding of case, as the API checks.
  const confirmed = deleted.every((tree) => typed[tree.treeId] === tree.name)

  const remove = useMutation({
    mutationFn: () =>
      api.deleteAccount(
        user.accessToken,
        deleted.map((tree) => ({ treeId: tree.treeId, name: typed[tree.treeId] ?? '' })),
      ),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: () => {
      signOut({ goodbye: true })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code !== undefined && STALE.has(error.code)) {
        onStale()
        return
      }
      setFailure(deleteFailure(error))
    },
  })

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (remove.isPending) event.preventDefault()
      }}
      className={DIALOG}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (confirmed && !remove.isPending) remove.mutate()
        }}
      >
        <h2 id={headingId} className="text-xl font-semibold">
          Delete your account?
        </h2>
        <p>You&apos;ll be signed out, and this can&apos;t be undone.</p>
        {leaving.length > 0 && (
          <>
            <p>You&apos;ll leave:</p>
            <ul aria-label="Trees you'll leave" className="list-disc pl-6">
              {leaving.map((tree) => (
                <li key={tree.treeId}>{tree.name}</li>
              ))}
            </ul>
          </>
        )}
        {deleted.length > 0 && (
          <>
            <p>
              You&apos;re the only member of these trees, so they&apos;ll be deleted with everything
              in them:
            </p>
            {deleted.map((tree, index) => (
              <div key={tree.treeId} className="flex flex-col gap-2">
                <label htmlFor={`${fieldId}-${String(index)}`} className={LABEL}>
                  Type {tree.name} to delete it
                </label>
                <input
                  id={`${fieldId}-${String(index)}`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={remove.isPending}
                  value={typed[tree.treeId] ?? ''}
                  onChange={(event) => {
                    const value = event.target.value
                    setTyped((old) => ({ ...old, [tree.treeId]: value }))
                  }}
                  className={FIELD}
                />
              </div>
            ))}
          </>
        )}
        {remove.isPending && <Loading>Deleting your account…</Loading>}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button type="submit" variant="danger" disabled={!confirmed || remove.isPending}>
            Delete my account
          </Button>
          {!remove.isPending && (
            <Button
              variant="secondary"
              onClick={() => {
                dialog.current?.close()
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      </form>
    </dialog>
  )
}
