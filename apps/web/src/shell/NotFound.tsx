import { Link } from '@tanstack/react-router'
import { PageHeading, usePageTitle } from './page.tsx'

/** For an address that leads nowhere. */
export function NotFound() {
  usePageTitle('Page not found')
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <PageHeading>Page not found</PageHeading>
      <p className="text-stone-600">There&apos;s nothing at this address.</p>
      <Link to="/" className="self-start text-stone-900 underline underline-offset-2">
        Your trees
      </Link>
    </div>
  )
}
