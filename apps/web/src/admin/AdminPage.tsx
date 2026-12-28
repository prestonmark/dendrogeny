import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useMe } from '../shell/queries.ts'
import { Status } from '../ui.tsx'

/**
 * The site admin's page (ADR 0012, #122). The admin's tools arrive with #125. The API refuses
 * anyone else, whatever this page shows.
 */
export function AdminPage() {
  usePageTitle('Admin')
  const me = useMe()
  return (
    <SitePage>
      <PageHeading>Admin</PageHeading>
      {me.isPending ? (
        <Status>Loading…</Status>
      ) : me.data?.admin ? (
        <p className="text-ink">
          You look after the site&apos;s accounts and trees. You can&apos;t see a tree&apos;s family
          details unless you&apos;re a member of it.
        </p>
      ) : (
        <p className="text-ink">Only the site&apos;s admin can see this page.</p>
      )}
    </SitePage>
  )
}
