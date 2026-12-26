import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Status } from '../ui.tsx'

// Only owners use it, so other members never download it (ADR 0010).
const ManageTree = lazy(() => import('./ManageTree.tsx'))

/** The owner's page for importing, exporting and clearing the tree (#65). */
export function ManagePage() {
  usePageTitle('Manage')
  const { tree } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()

  if (tree.role !== 'owner') {
    return (
      <>
        <PageHeading>Manage this tree</PageHeading>
        <p className="text-ink">Only the tree&apos;s owner can import, export or clear it.</p>
        <Link
          to="/trees/$treeId"
          params={{ treeId: tree.treeId }}
          className="self-start text-accent underline underline-offset-4 hover:text-ink"
        >
          Back to the tree
        </Link>
      </>
    )
  }
  return (
    <Suspense fallback={<Status>Loading…</Status>}>
      <ManageTree
        api={api}
        accessToken={user.accessToken}
        tree={tree}
        onTreeChanged={() =>
          void queryClient.invalidateQueries({ queryKey: graphKey(tree.treeId) })
        }
      />
    </Suspense>
  )
}
