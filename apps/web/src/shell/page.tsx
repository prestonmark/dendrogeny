import { useEffect, useRef, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Alert, Button } from '../ui.tsx'
import { useServices, useSession } from './services.tsx'

/**
 * Sets the browser tab's title. Titles name the page, never a person, because browser
 * history is kept on disk (ADR 0010).
 */
export function usePageTitle(title: string | undefined) {
  const { siteName } = useServices()
  useEffect(() => {
    document.title = title === undefined ? siteName : `${title} · ${siteName}`
  }, [title, siteName])
}

/**
 * The page's one level-1 heading. After the address changes it takes focus, so screen
 * readers announce the new page and keyboard users start from its top.
 */
export function PageHeading({ id, children }: { id?: string; children: ReactNode }) {
  const { takeHeadingFocus } = useServices()
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (takeHeadingFocus()) ref.current?.focus()
  }, [takeHeadingFocus])
  return (
    <h1
      id={id}
      ref={ref}
      tabIndex={-1}
      className="text-2xl font-semibold tracking-tight text-stone-900 focus:outline-none sm:text-3xl"
    >
      {children}
    </h1>
  )
}

/** Explains a failed load: sign in again when the session has ended, else try again. */
export function LoadError({
  error,
  what,
  onRetry,
}: {
  error: unknown
  /** Such as "your trees". */
  what: string
  onRetry: () => void
}) {
  const { signInAgain } = useSession()
  if (error instanceof ApiError && error.status === 401) {
    return (
      <>
        <Alert>Your session has ended. Please sign in again.</Alert>
        <Button onClick={signInAgain}>Sign in again</Button>
      </>
    )
  }
  return (
    <>
      <Alert>We couldn&apos;t load {what}.</Alert>
      <Button onClick={onRetry}>Try again</Button>
    </>
  )
}
