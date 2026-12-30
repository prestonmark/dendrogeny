import { Link } from '@tanstack/react-router'
import { NotFoundPicture } from '../brand/Pictures.tsx'
import { PageHeading, usePageTitle } from './page.tsx'

/** For an address that leads nowhere. */
export function NotFound() {
  usePageTitle('Page not found')
  return (
    <div className="flex w-full flex-col gap-4 p-4 sm:p-6">
      <PageHeading>Page not found</PageHeading>
      <NotFoundPicture />
      <p className="text-quiet">There&apos;s nothing at this address.</p>
      <Link to="/" className="self-start text-accent underline underline-offset-4 hover:text-ink">
        Your trees
      </Link>
    </div>
  )
}
