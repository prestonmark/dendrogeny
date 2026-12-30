import type { AdminTreeDetail } from '@dendrogeny/domain'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useLocation, useNavigate } from '@tanstack/react-router'
import { Loading } from '../brand/Loading.tsx'
import { DeleteSection } from '../manage/DeleteSection.tsx'
import type { MemberContext } from '../members/members.ts'
import { ManageMembers } from '../members/MembersPage.tsx'
import { SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { CARD, LINK } from '../ui.tsx'
import { adminTreeKey, adminTreesKey, adminUsersKey, formatDay, isNotFound } from './admin.ts'

const route = getRouteApi('/_app/admin/trees/$treeId')

/**
 * One tree, for the admin (#125): its members, managed as its owners manage them but through
 * the admin's routes, and deleting it once its name is typed. Never its family data. The tab's
 * title never names it, as browser history is kept on disk (ADR 0010).
 */
export function AdminTreePage() {
  usePageTitle('Tree')
  const { treeId } = route.useParams()
  const { api } = useServices()
  const { user } = useSession()
  const tree = useQuery({
    queryKey: adminTreeKey(treeId),
    queryFn: () => api.fetchAdminTree(user.accessToken, treeId),
  })

  const back = (
    <Link to="/admin/trees" className={`self-start ${LINK}`}>
      All trees
    </Link>
  )

  if (tree.isPending) {
    return (
      <SitePage>
        {back}
        <Loading>Loading the tree…</Loading>
      </SitePage>
    )
  }
  if (tree.isError) {
    return (
      <SitePage>
        {back}
        {isNotFound(tree.error) ? (
          <>
            <PageHeading>Tree not found</PageHeading>
            <p className="text-quiet">
              There&apos;s no tree with this ID. It may have been deleted.
            </p>
          </>
        ) : (
          <>
            <PageHeading>Tree</PageHeading>
            <LoadError error={tree.error} what="the tree" onRetry={() => void tree.refetch()} />
          </>
        )}
      </SitePage>
    )
  }
  return (
    <SitePage>
      {back}
      <Tree tree={tree.data} />
    </SitePage>
  )
}

function Tree({ tree }: { tree: AdminTreeDetail }) {
  const { api } = useServices()
  const { user } = useSession()
  const me = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const created = useLocation({ select: (location) => location.state.createdTree })
  const { treeId } = tree

  const context: MemberContext = {
    tree,
    scope: 'admin',
    queryKey: adminTreeKey(treeId),
    update: (client, change) => {
      client.setQueryData<AdminTreeDetail>(
        adminTreeKey(treeId),
        (old) => old && { ...old, members: change(old.members) },
      )
      // Accounts' trees and the trees' members change with it.
      void client.invalidateQueries({ queryKey: adminUsersKey })
      void client.invalidateQueries({ queryKey: adminTreesKey })
    },
    youId: me.data?.userId,
    linkToUser: true,
  }

  return (
    <>
      <PageHeading>{tree.name}</PageHeading>
      {created !== undefined && created.name === tree.name && (
        <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-ink">
          {created.name} is ready. An invitation has gone to {created.ownerEmail}.
        </p>
      )}
      {tree.createdAt !== undefined && (
        <p className="text-quiet">Created {formatDay(tree.createdAt)}</p>
      )}
      <ManageMembers context={context} members={tree.members} />
      <section aria-labelledby="admin-delete-tree" className={CARD}>
        <h2 id="admin-delete-tree" className="text-xl font-semibold">
          Delete tree
        </h2>
        <DeleteSection
          api={api}
          accessToken={user.accessToken}
          treeId={treeId}
          treeName={tree.name}
          // The admin isn't bound by an owner keeping one tree (ADR 0012).
          ownsAnotherTree
          start={(confirm) => api.startAdminTreeDeletion(user.accessToken, treeId, confirm)}
          onDeleted={() => {
            void (async () => {
              await queryClient.invalidateQueries({ queryKey: adminTreesKey })
              void queryClient.invalidateQueries({ queryKey: adminUsersKey })
              await navigate({ to: '/admin/trees', state: { deletedTreeName: tree.name } })
              queryClient.removeQueries({ queryKey: adminTreeKey(treeId) })
            })()
          }}
        />
      </section>
    </>
  )
}
