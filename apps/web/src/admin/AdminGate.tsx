import { Outlet } from '@tanstack/react-router'
import { Loading } from '../brand/Loading.tsx'
import { SitePage } from '../shell/Header.tsx'
import { NotFound } from '../shell/NotFound.tsx'
import { useMe } from '../shell/queries.ts'

/**
 * Lets only the site's admin into the admin pages (#125). Anyone else sees "Page not found",
 * as for any address that leads nowhere, and the pages behind it are never loaded. The API
 * refuses them anyway (ADR 0012).
 */
export function AdminGate() {
  const me = useMe()
  if (me.data?.admin) return <Outlet />
  if (me.isPending) {
    return (
      <SitePage>
        <Loading>Loading…</Loading>
      </SitePage>
    )
  }
  return <NotFound />
}
