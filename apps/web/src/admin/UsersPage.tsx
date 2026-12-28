import type { AdminUser } from '@dendrogeny/domain'
import { Link, useLocation } from '@tanstack/react-router'
import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { LINK } from '../ui.tsx'
import { adminUsersKey, count, STATUS_NAMES, useAllPages } from './admin.ts'
import { SearchableList } from './SearchableList.tsx'

/** By email, ignoring case, with accounts that have none last. */
function byEmail(a: AdminUser, b: AdminUser) {
  if (a.email === undefined || b.email === undefined) {
    return Number(a.email === undefined) - Number(b.email === undefined)
  }
  return a.email.localeCompare(b.email, 'en', { sensitivity: 'base' })
}

/** Every account on the site, for the admin, searchable by email (#125). */
export function UsersPage() {
  usePageTitle('Users')
  const { api } = useServices()
  const { user } = useSession()
  const deleted = useLocation({ select: (location) => location.state.deletedAccount })
  const users = useAllPages(adminUsersKey, async (cursor) => {
    const page = await api.fetchAdminUsers(user.accessToken, cursor)
    return {
      items: page.users,
      ...(page.nextCursor !== undefined && { nextCursor: page.nextCursor }),
    }
  })

  return (
    <SitePage>
      <Link to="/admin" className={`self-start ${LINK}`}>
        Admin
      </Link>
      <PageHeading>Users</PageHeading>
      {deleted !== undefined && (
        <p role="status" className="rounded-2xl border border-line bg-surface p-4 text-ink">
          {deleted.email === undefined
            ? 'The account has been deleted.'
            : `${deleted.email} has been deleted.`}
        </p>
      )}
      <SearchableList
        {...users}
        items={users.items && [...users.items].sort(byEmail)}
        noun="user"
        searchLabel="Search users by email"
        textOf={(each) => each.email}
        keyOf={(each) => each.userId}
      >
        {(each) => (
          <>
            <p className="font-semibold break-words">
              <Link to="/admin/users/$userId" params={{ userId: each.userId }} className={LINK}>
                {each.email ?? 'No email recorded'}
              </Link>
            </p>
            <p className="text-sm text-quiet">
              {STATUS_NAMES[each.status]} ·{' '}
              {each.memberships.length === 0 ? 'No trees' : count(each.memberships.length, 'tree')}
            </p>
          </>
        )}
      </SearchableList>
    </SitePage>
  )
}
