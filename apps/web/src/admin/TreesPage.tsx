import type { AdminTree } from '@dendrogeny/domain'
import { Link, useLocation } from '@tanstack/react-router'
import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { LINK } from '../ui.tsx'
import { adminTreesKey, count, useAllPages } from './admin.ts'
import { SearchableList } from './SearchableList.tsx'

const byName = (a: AdminTree, b: AdminTree) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })

/** Such as "Owner: ash@example.com" or "Owners: ash@…, birch@…". */
function ownersOf(tree: AdminTree) {
  if (tree.owners.length === 0) return 'No owner'
  const names = tree.owners.map((owner) => owner.email ?? 'no email recorded').join(', ')
  return `${tree.owners.length === 1 ? 'Owner' : 'Owners'}: ${names}`
}

/** Every tree on the site, for the admin, searchable by name (#125). */
export function TreesPage() {
  usePageTitle('Trees')
  const { api } = useServices()
  const { user } = useSession()
  const deleted = useLocation({ select: (location) => location.state.deletedTreeName })
  const trees = useAllPages(adminTreesKey, async (cursor) => {
    const page = await api.fetchAdminTrees(user.accessToken, cursor)
    return {
      items: page.trees,
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
  })

  return (
    <SitePage>
      <Link to="/admin" className={`self-start ${LINK}`}>
        Admin
      </Link>
      <PageHeading>Trees</PageHeading>
      {deleted !== undefined && (
        <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-ink">
          {deleted} has been deleted.
        </p>
      )}
      <Link to="/admin/trees/new" className={`self-start ${LINK}`}>
        Create a tree
      </Link>
      <SearchableList
        {...trees}
        items={trees.items && [...trees.items].sort(byName)}
        noun="tree"
        searchLabel="Search trees by name"
        textOf={(each) => each.name}
        keyOf={(each) => each.treeId}
      >
        {(each) => (
          <>
            <p className="font-semibold break-words">
              <Link to="/admin/trees/$treeId" params={{ treeId: each.treeId }} className={LINK}>
                {each.name}
              </Link>
            </p>
            <p className="text-sm break-words text-quiet">
              {ownersOf(each)} · {count(each.memberCount, 'member')}
            </p>
          </>
        )}
      </SearchableList>
    </SitePage>
  )
}
