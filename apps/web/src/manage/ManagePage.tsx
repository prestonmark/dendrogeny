import { useQueryClient } from '@tanstack/react-query'
import type { Me } from '@dendrogeny/domain'
import { Link, useNavigate } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey, meKey, useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'

// Only owners use it, so other members never download it (ADR 0010).
const ManageTree = lazy(() => import('./ManageTree.tsx'))

/** The owner's page for renaming, importing, clearing and deleting the tree. */
export function ManagePage() {
  usePageTitle('Manage')
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const me = useMe()
  const ownsAnotherTree =
    (me.data?.trees ?? []).filter((each) => each.role === 'owner' && each.treeId !== tree.treeId)
      .length > 0

  if (tree.role !== 'owner') {
    return (
      <>
        <PageHeading>Manage this tree</PageHeading>
        <p className="text-ink">
          Only the tree&apos;s owner can rename, import, clear or delete it.
        </p>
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
    <Suspense fallback={<Loading>Loading…</Loading>}>
      <ManageTree
        api={api}
        accessToken={user.accessToken}
        tree={tree}
        hasPeople={graph.people.length > 0}
        onTreeChanged={() =>
          void queryClient.invalidateQueries({ queryKey: graphKey(tree.treeId) })
        }
        ownsAnotherTree={ownsAnotherTree}
        onTreeRenamed={(name) => {
          // The header and the tree list read the name from here.
          queryClient.setQueryData<Me>(
            meKey,
            (old) =>
              old && {
                ...old,
                trees: old.trees.map((each) =>
                  each.treeId === tree.treeId ? { ...each, name } : each,
                ),
              },
          )
          void queryClient.invalidateQueries({ queryKey: meKey })
        }}
        onTreeDeleted={() => {
          void (async () => {
            // Leave the tree first, so its pages don't show it missing on the way out.
            await navigate({ to: '/', state: { deletedTreeName: tree.name } })
            queryClient.setQueryData<Me>(
              meKey,
              (old) =>
                old && { ...old, trees: old.trees.filter((each) => each.treeId !== tree.treeId) },
            )
            queryClient.removeQueries({ queryKey: graphKey(tree.treeId) })
            void queryClient.invalidateQueries({ queryKey: meKey })
          })()
        }}
      />
    </Suspense>
  )
}
