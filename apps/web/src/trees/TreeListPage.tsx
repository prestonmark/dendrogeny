import { NoTreesPicture } from '../brand/Pictures.tsx'
import type { Me, Role } from '@dendrogeny/domain'
import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { useLayoutEffect } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { AcornMark } from '../brand/Marks.tsx'
import { LINK } from '../ui.tsx'
import { SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'

const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
}

const HEADING_ID = 'your-trees'

/**
 * The trees the person belongs to. With only one, it goes straight there, unless it has just
 * said a tree was deleted or left.
 */
export function TreeListPage() {
  usePageTitle('Your trees')
  const me = useMe()
  const { user } = useSession()
  const { auth } = useServices()
  const deleted = useLocation({ select: (location) => location.state.deletedTreeName })
  const left = useLocation({ select: (location) => location.state.leftTreeName })

  const only = me.data?.trees.length === 1 ? me.data.trees[0] : undefined
  if (only && deleted === undefined && left === undefined) {
    return <GoToOnlyTree treeId={only.treeId} />
  }
  const ownsATree = me.data?.trees.some((tree) => tree.role === 'owner') ?? false

  return (
    <SitePage>
      <PageHeading id={HEADING_ID}>Your family trees</PageHeading>
      {user.email && <p className="text-quiet">Signed in as {user.email}</p>}
      {deleted !== undefined && (
        <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-ink">
          {deleted} has been deleted.
        </p>
      )}
      {left !== undefined && (
        <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-ink">
          You&apos;ve left {left}.
        </p>
      )}
      {me.isPending && <Loading>Loading your trees…</Loading>}
      {me.isError && (
        <LoadError error={me.error} what="your trees" onRetry={() => void me.refetch()} />
      )}
      {me.data && <TreeList me={me.data} />}
      {ownsATree && (
        <Link to="/trees/new" className={`inline-flex items-center gap-2 self-start ${LINK}`}>
          <AcornMark size={20} className="shrink-0" />
          Create a tree
        </Link>
      )}

      <section aria-labelledby="passkey-heading" className="flex flex-col gap-2">
        <h2 id="passkey-heading" className="text-lg font-semibold text-ink">
          Sign in faster next time
        </h2>
        <p className="text-quiet">
          A passkey lets you sign in with your face, fingerprint or screen lock instead of an
          emailed code.
        </p>
        <a
          href={auth.addPasskeyUrl()}
          className="min-h-11 w-full rounded-full border border-quiet bg-surface px-5 py-2.5 text-center font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:self-start"
        >
          Add a passkey
        </a>
      </section>
    </SitePage>
  )
}

/**
 * Goes to the person's one tree, unless they've already chosen another page: this page stays
 * up while that one loads, and going to the tree then would undo their click.
 */
function GoToOnlyTree({ treeId }: { treeId: string }) {
  const router = useRouter()
  const navigate = useNavigate()
  useLayoutEffect(() => {
    // The address changes as soon as a link is clicked, before the new page is drawn.
    if (router.history.location.pathname !== '/') return
    void navigate({ to: '/trees/$treeId', params: { treeId }, replace: true })
  }, [router, navigate, treeId])
  return null
}

function TreeList({ me }: { me: Me }) {
  if (me.trees.length === 0 && me.admin) {
    return (
      <>
        <NoTreesPicture />
        <p className="text-quiet">
          You&apos;re the site&apos;s admin, and not a member of any tree. You can&apos;t see a
          tree&apos;s family details unless you&apos;re a member of it.
        </p>
        <Link to="/admin/users" className={`self-start ${LINK}`}>
          Look after users and trees
        </Link>
      </>
    )
  }
  if (me.trees.length === 0) {
    return (
      <>
        <NoTreesPicture />
        <p className="text-quiet">
          You haven&apos;t been added to a family tree yet. Ask the person who invited you.
        </p>
      </>
    )
  }
  return (
    <ul
      aria-labelledby={HEADING_ID}
      className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface"
    >
      {me.trees.map((tree) => (
        <li key={tree.treeId} className="flex items-center justify-between gap-4 px-4 py-3">
          <Link
            to="/trees/$treeId"
            params={{ treeId: tree.treeId }}
            className="min-h-11 content-center rounded-sm font-semibold text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {tree.name}
          </Link>
          <span className="flex items-center gap-4">
            <span className="text-sm text-quiet">{ROLE_LABELS[tree.role]}</span>
            {tree.role === 'owner' && (
              <Link
                to="/trees/$treeId/manage"
                params={{ treeId: tree.treeId }}
                aria-label={`Manage ${tree.name}`}
                className="min-h-11 content-center rounded-full px-3 text-sm font-semibold text-accent underline underline-offset-4 hover:bg-highlight hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Manage
              </Link>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}
