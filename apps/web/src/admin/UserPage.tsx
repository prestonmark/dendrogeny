import type { AccountDeletionPlan, AdminUser } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { DIALOG, ROLE_NAMES } from '../members/members.ts'
import { SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, CARD, FIELD, LABEL, LINK, Status } from '../ui.tsx'
import {
  adminFailure,
  adminTreesKey,
  adminUserKey,
  adminUsersKey,
  formatDay,
  isNotFound,
  STATUS_NAMES,
  userDeletionKey,
} from './admin.ts'

const route = getRouteApi('/_app/admin/users/$userId')

const TREES_CHANGED = 'Their trees have changed since this page loaded. Check them again below.'

/** The plan the page showed is out of date. */
const STALE = new Set(['last_owner', 'confirmation_mismatch'])

/** How the page names the account: by email, or words for one without. */
const nameOf = (user: AdminUser) => user.email ?? 'this account'
const nameFirstOf = (user: AdminUser) => user.email ?? 'This account'

const adminAccount = (user: AdminUser) =>
  `${nameFirstOf(user)} is an admin. Remove them from the admins group with the pnpm admin script first.`

/**
 * One account, for the admin (#125): its status and trees, turning its sign-in off or on, and
 * deleting it as the person could themselves (#121), once its email is typed. The tab's
 * title never names them, as browser history is kept on disk (ADR 0010).
 */
export function UserPage() {
  usePageTitle('User')
  const { userId } = route.useParams()
  const { api } = useServices()
  const { user: session } = useSession()
  const account = useQuery({
    queryKey: adminUserKey(userId),
    queryFn: () => api.fetchAdminUser(session.accessToken, userId),
  })

  const back = (
    <Link to="/admin/users" className={`self-start ${LINK}`}>
      All users
    </Link>
  )

  if (account.isPending) {
    return (
      <SitePage>
        {back}
        <Loading>Loading the account…</Loading>
      </SitePage>
    )
  }
  if (account.isError) {
    return (
      <SitePage>
        {back}
        {isNotFound(account.error) ? (
          <>
            <PageHeading>Account not found</PageHeading>
            <p className="text-quiet">
              There&apos;s no account with this ID. It may have been deleted.
            </p>
          </>
        ) : (
          <>
            <PageHeading>User</PageHeading>
            <LoadError
              error={account.error}
              what="the account"
              onRetry={() => void account.refetch()}
            />
          </>
        )}
      </SitePage>
    )
  }
  return (
    <SitePage>
      {back}
      <Account user={account.data} />
    </SitePage>
  )
}

function Account({ user }: { user: AdminUser }) {
  const me = useMe()
  const isYou = me.data?.userId === user.userId

  return (
    <>
      <PageHeading>{user.email ?? 'Account with no email'}</PageHeading>
      <div className="flex flex-col gap-1">
        <p className="text-ink">Status: {STATUS_NAMES[user.status]}</p>
        {user.createdAt !== undefined && (
          <p className="text-quiet">Account created {formatDay(user.createdAt)}</p>
        )}
      </div>
      <section aria-labelledby="user-trees" className={CARD}>
        <h2 id="user-trees" className="text-xl font-semibold">
          Trees
        </h2>
        {user.memberships.length === 0 ? (
          <p className="text-ink">In no tree.</p>
        ) : (
          <ul aria-label="Trees they're in" className="flex flex-col gap-2">
            {user.memberships.map((membership) => (
              <li key={membership.treeId} className="break-words">
                <Link
                  to="/admin/trees/$treeId"
                  params={{ treeId: membership.treeId }}
                  className={LINK}
                >
                  {membership.treeName}
                </Link>
                {` · ${ROLE_NAMES[membership.role]}`}
              </li>
            ))}
          </ul>
        )}
      </section>
      {isYou ? (
        <p className="text-ink">
          This is your own account. You can&apos;t turn off its sign-in or delete it here.
        </p>
      ) : (
        <>
          <SignInSection user={user} />
          <DeleteSection user={user} />
        </>
      )}
    </>
  )
}

/** Turning sign-in off, which asks first, or back on, which doesn't. */
function SignInSection({ user }: { user: AdminUser }) {
  const { api } = useServices()
  const { user: session } = useSession()
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [notice, setNotice] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const offButton = useRef<HTMLButtonElement>(null)
  const isOff = user.status === 'sign_in_off'

  const change = useMutation({
    mutationFn: (enabled: boolean) => api.setSignIn(session.accessToken, user.userId, enabled),
    onMutate: () => {
      setNotice(undefined)
      setFailure(undefined)
    },
    onSuccess: (changed) => {
      queryClient.setQueryData(adminUserKey(user.userId), changed)
      void queryClient.invalidateQueries({ queryKey: adminUsersKey })
      setAsking(false)
      setNotice(
        changed.status === 'sign_in_off'
          ? `Sign-in is off for ${nameOf(user)}.`
          : `Sign-in is on again for ${nameOf(user)}.`,
      )
    },
    onError: (error) => {
      setFailure(
        adminFailure(error, {
          codes: { admin_account: adminAccount(user) },
          otherwise: "We couldn't change their sign-in. Please try again.",
        }),
      )
    },
  })

  return (
    <section aria-labelledby="user-sign-in" className={CARD}>
      <h2 id="user-sign-in" className="text-xl font-semibold">
        Sign-in
      </h2>
      {notice !== undefined && <Status>{notice}</Status>}
      {isOff ? (
        <>
          <p className="text-ink">Sign-in is off: they can&apos;t sign in or use the site.</p>
          {failure !== undefined && <Alert>{failure}</Alert>}
          <Button
            disabled={change.isPending}
            onClick={() => {
              change.mutate(true)
            }}
          >
            Turn sign-in on
          </Button>
        </>
      ) : (
        <>
          <p className="text-quiet">
            Turning sign-in off signs them out everywhere at once. They can&apos;t sign in again
            until it&apos;s turned back on.
          </p>
          <button
            ref={offButton}
            type="button"
            className="min-h-11 w-full rounded-full border border-quiet bg-surface px-5 py-2.5 font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:self-start"
            onClick={() => {
              setNotice(undefined)
              setFailure(undefined)
              setAsking(true)
            }}
          >
            Turn sign-in off
          </button>
        </>
      )}
      {asking && (
        <SignInDialog
          user={user}
          pending={change.isPending}
          failure={failure}
          onConfirm={() => {
            change.mutate(false)
          }}
          onClose={() => {
            setAsking(false)
            setFailure(undefined)
            offButton.current?.focus()
          }}
        />
      )}
    </section>
  )
}

function SignInDialog({
  user,
  pending,
  failure,
  onConfirm,
  onClose,
}: {
  user: AdminUser
  pending: boolean
  failure: string | undefined
  onConfirm: () => void
  onClose: () => void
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
        if (pending) event.preventDefault()
      }}
      className={DIALOG}
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold break-words">
          Turn off sign-in for {nameOf(user)}?
        </h2>
        <p>
          They&apos;re signed out everywhere at once, and can&apos;t sign in until you turn it back
          on.
        </p>
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="danger" disabled={pending} onClick={onConfirm}>
            Turn sign-in off
          </Button>
          <Button
            variant="secondary"
            disabled={pending}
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

/** What deleting would do, then deleting once the admin has typed their email. */
function DeleteSection({ user }: { user: AdminUser }) {
  const { api } = useServices()
  const { user: session } = useSession()
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState<string>()
  const plan = useQuery({
    queryKey: userDeletionKey(user.userId),
    queryFn: () => api.fetchUserDeletion(session.accessToken, user.userId),
  })
  const names = new Map(user.memberships.map((each) => [each.treeId, each.treeName]))
  const treesOf = (ids: string[]) =>
    ids.map((treeId) => ({ treeId, name: names.get(treeId) ?? 'A tree' }))

  return (
    <section aria-labelledby="user-delete" className={CARD}>
      <h2 id="user-delete" className="text-xl font-semibold">
        Delete user
      </h2>
      <p className="text-quiet">
        Deleting the account takes them out of every tree. It can&apos;t be undone, but they can be
        invited again.
      </p>
      {notice !== undefined && <Alert>{notice}</Alert>}
      {plan.isPending ? (
        <Loading>Checking their trees…</Loading>
      ) : plan.isError ? (
        <LoadError error={plan.error} what="their trees" onRetry={() => void plan.refetch()} />
      ) : plan.data.lastOwnerOf.length > 0 ? (
        <>
          <p className="text-ink">
            {nameFirstOf(user)} is the only owner of a tree with other members. Make someone else an
            owner first, or remove the other members.
          </p>
          <ul aria-label="Trees to hand over" className="flex flex-col gap-2">
            {treesOf(plan.data.lastOwnerOf).map((tree) => (
              <li key={tree.treeId}>
                <Link to="/admin/trees/$treeId" params={{ treeId: tree.treeId }} className={LINK}>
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
          Delete user
        </Button>
      )}
      {deleting && plan.data && (
        <DeleteDialog
          user={user}
          plan={plan.data}
          treesOf={treesOf}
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
    </section>
  )
}

function DeleteDialog({
  user,
  plan,
  treesOf,
  onStale,
  onClose,
}: {
  user: AdminUser
  plan: AccountDeletionPlan
  treesOf: (ids: string[]) => { treeId: string; name: string }[]
  onStale: () => void
  onClose: () => void
}) {
  const { api } = useServices()
  const { user: session } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const fieldId = useId()
  const [typedNames, setTypedNames] = useState<Record<string, string>>({})
  const [typedAccount, setTypedAccount] = useState('')
  const [failure, setFailure] = useState<string>()
  const leaving = treesOf(plan.treesToLeave)
  const deleted = treesOf(plan.treesToDelete)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // Their email in any case, as addresses are; a tree's name exactly, as the API checks.
  const accountTyped =
    user.email === undefined
      ? typedAccount.trim() === user.userId
      : typedAccount.trim().toLowerCase() === user.email.toLowerCase()
  const confirmed = accountTyped && deleted.every((tree) => typedNames[tree.treeId] === tree.name)

  const remove = useMutation({
    mutationFn: () =>
      api.deleteUser(
        session.accessToken,
        user.userId,
        deleted.map((tree) => ({ treeId: tree.treeId, name: typedNames[tree.treeId] ?? '' })),
      ),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminUsersKey })
      void queryClient.invalidateQueries({ queryKey: adminTreesKey })
      await navigate({
        to: '/admin/users',
        state: { deletedAccount: user.email === undefined ? {} : { email: user.email } },
      })
      queryClient.removeQueries({ queryKey: adminUserKey(user.userId) })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code !== undefined && STALE.has(error.code)) {
        onStale()
        return
      }
      setFailure(
        adminFailure(error, {
          codes: {
            import_in_progress:
              'A tree that would be deleted is busy with an import or clear. Try again once it has finished.',
            clear_in_progress:
              'A tree that would be deleted is busy with an import or clear. Try again once it has finished.',
            clone_in_progress:
              'A tree that would be deleted is still being copied. Try again once it has finished.',
            admin_account: adminAccount(user),
          },
          otherwise: "We couldn't delete the account. Please try again.",
        }),
      )
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    if (confirmed && !remove.isPending) remove.mutate()
  }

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
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <h2 id={headingId} className="text-xl font-semibold break-words">
          Delete {nameOf(user)}?
        </h2>
        <p>This can&apos;t be undone.</p>
        {leaving.length > 0 && (
          <>
            <p>They&apos;ll leave:</p>
            <ul aria-label="Trees they'll leave" className="list-disc pl-6">
              {leaving.map((tree) => (
                <li key={tree.treeId}>{tree.name}</li>
              ))}
            </ul>
          </>
        )}
        {deleted.length > 0 && (
          <>
            <p>
              They&apos;re the only member of these trees, so they&apos;ll be deleted with
              everything in them:
            </p>
            {deleted.map((tree, index) => (
              <div key={tree.treeId} className="flex flex-col gap-2">
                <label htmlFor={`${fieldId}-tree-${String(index)}`} className={LABEL}>
                  Type {tree.name} to delete it
                </label>
                <input
                  id={`${fieldId}-tree-${String(index)}`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={remove.isPending}
                  value={typedNames[tree.treeId] ?? ''}
                  onChange={(event) => {
                    const value = event.target.value
                    setTypedNames((old) => ({ ...old, [tree.treeId]: value }))
                  }}
                  className={FIELD}
                />
              </div>
            ))}
          </>
        )}
        <div className="flex flex-col gap-2">
          <label htmlFor={`${fieldId}-account`} className={`break-words ${LABEL}`}>
            {user.email === undefined
              ? `Type their user ID, ${user.userId}, to confirm`
              : `Type their email, ${user.email}, to confirm`}
          </label>
          <input
            id={`${fieldId}-account`}
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={remove.isPending}
            value={typedAccount}
            onChange={(event) => {
              setTypedAccount(event.target.value)
            }}
            className={FIELD}
          />
        </div>
        {remove.isPending && <Loading>Deleting the account…</Loading>}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button type="submit" variant="danger" disabled={!confirmed || remove.isPending}>
            Delete user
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
