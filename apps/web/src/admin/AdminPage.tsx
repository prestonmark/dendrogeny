import { Link } from '@tanstack/react-router'
import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { CARD, LINK } from '../ui.tsx'

/**
 * The site admin's home (ADR 0012, #122, #125): what the admin looks after, and the way to
 * its accounts and trees. Only the admin gets here (AdminGate).
 */
export function AdminPage() {
  usePageTitle('Admin')
  return (
    <SitePage>
      <PageHeading>Admin</PageHeading>
      <p className="text-ink">
        You look after the site&apos;s accounts and trees. You can&apos;t see a tree&apos;s family
        details unless you&apos;re a member of it.
      </p>
      <nav aria-label="Admin" className="grid gap-3 sm:grid-cols-3">
        <div className={CARD}>
          <Link to="/admin/users" className={`text-lg ${LINK}`}>
            Users
          </Link>
          <p className="text-quiet">Every account: turn sign-in off or on, or delete an account.</p>
        </div>
        <div className={CARD}>
          <Link to="/admin/trees" className={`text-lg ${LINK}`}>
            Trees
          </Link>
          <p className="text-quiet">
            Every tree: its members, invitations and roles, or delete it.
          </p>
        </div>
        <div className={CARD}>
          <Link to="/admin/trees/new" className={`text-lg ${LINK}`}>
            Create a tree
          </Link>
          <p className="text-quiet">A tree for someone, who is invited as its owner.</p>
        </div>
      </nav>
    </SitePage>
  )
}
