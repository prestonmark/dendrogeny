import { usePageTitle } from '../shell/page.tsx'
import { useServices } from '../shell/services.tsx'
import { Footer } from '../shell/SignInGate.tsx'
import { LINK } from '../ui.tsx'

/**
 * Where someone lands once their account has been deleted (#121): public, as they're signed
 * out, and it loads nothing.
 */
export function GoodbyePage() {
  const { siteName } = useServices()
  usePageTitle('Goodbye')
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 text-ink">
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        Your account has been deleted
      </h1>
      <p>You&apos;ve been signed out. If you&apos;re invited again, you can sign in again.</p>
      <a href="/" className={`self-start ${LINK}`}>
        Back to {siteName}
      </a>
      <Footer />
    </main>
  )
}
