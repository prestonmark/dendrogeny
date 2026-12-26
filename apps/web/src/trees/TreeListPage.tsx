import type { Me, Role } from '@dendrogeny/domain'
import { Link, Navigate } from '@tanstack/react-router'
import { Status } from '../ui.tsx'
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

/** The trees the person belongs to. With only one, it goes straight there. */
export function TreeListPage() {
  usePageTitle('Your trees')
  const me = useMe()
  const { user } = useSession()
  const { auth } = useServices()

  const only = me.data?.trees.length === 1 ? me.data.trees[0] : undefined
  if (only) return <Navigate to="/trees/$treeId" params={{ treeId: only.treeId }} replace />

  return (
    <SitePage>
      <PageHeading id={HEADING_ID}>Your family trees</PageHeading>
      {user.email && <p className="text-stone-600">Signed in as {user.email}</p>}
      {me.isPending && <Status>Loading your trees…</Status>}
      {me.isError && (
        <LoadError error={me.error} what="your trees" onRetry={() => void me.refetch()} />
      )}
      {me.data && <TreeList me={me.data} />}

      <section aria-labelledby="passkey-heading" className="flex flex-col gap-2">
        <h2 id="passkey-heading" className="text-lg font-medium text-stone-900">
          Sign in faster next time
        </h2>
        <p className="text-stone-600">
          A passkey lets you sign in with your face, fingerprint or screen lock instead of an
          emailed code.
        </p>
        <a
          href={auth.addPasskeyUrl()}
          className="w-full rounded-lg border border-stone-300 px-4 py-3 text-center font-medium text-stone-900 sm:w-auto sm:self-start"
        >
          Add a passkey
        </a>
      </section>
    </SitePage>
  )
}

function TreeList({ me }: { me: Me }) {
  if (me.trees.length === 0) {
    return (
      <p className="text-stone-600">
        You haven&apos;t been added to a family tree yet. Ask the person who invited you.
      </p>
    )
  }
  return (
    <ul
      aria-labelledby={HEADING_ID}
      className="flex flex-col divide-y divide-stone-200 rounded-lg border border-stone-200"
    >
      {me.trees.map((tree) => (
        <li key={tree.treeId} className="flex items-center justify-between gap-4 px-4 py-3">
          <Link
            to="/trees/$treeId"
            params={{ treeId: tree.treeId }}
            className="min-h-11 content-center font-medium text-stone-900 underline-offset-2 hover:underline"
          >
            {tree.name}
          </Link>
          <span className="flex items-center gap-4">
            <span className="text-sm text-stone-600">{ROLE_LABELS[tree.role]}</span>
            {tree.role === 'owner' && (
              <Link
                to="/trees/$treeId/manage"
                params={{ treeId: tree.treeId }}
                aria-label={`Manage ${tree.name}`}
                className="min-h-11 content-center rounded px-2 text-sm font-medium text-stone-900 underline underline-offset-2 hover:bg-stone-100"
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
