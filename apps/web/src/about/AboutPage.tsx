import { OakMark } from '../brand/Marks.tsx'
import { usePageTitle } from '../shell/page.tsx'
import { useServices } from '../shell/services.tsx'
import { LINK } from '../ui.tsx'

/** Where Dendrogeny's code is published; the repository is public. */
export const SOURCE_CODE_URL = 'https://github.com/prestonmark/dendrogeny'

/**
 * Who built the site and why (#179): public, like Help and Privacy. The creator's name is a
 * deployment setting, so the code never names anyone.
 */
export function AboutPage() {
  const { siteName, creatorName } = useServices()
  usePageTitle('About')

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 text-ink">
      <OakMark size={64} className="text-accent" />
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        About {siteName}
      </h1>

      <p>
        {siteName} was built by {creatorName} as a safe, private place for a family to work on its
        history together.
      </p>
      <p>
        It&apos;s also a way to keep development skills sharp and to try newer ways of building
        software, including working with AI.
      </p>
      <p>
        The{' '}
        <a href={SOURCE_CODE_URL} className={LINK}>
          source code on GitHub
        </a>{' '}
        is public. It holds no family&apos;s data.
      </p>
      <p>
        To find your way around, see{' '}
        <a href="/help" className={LINK}>
          Help
        </a>
        . To see what the site keeps about you, see{' '}
        <a href="/privacy" className={LINK}>
          Privacy
        </a>
        .
      </p>

      <footer className="border-t border-line pt-4 text-sm">
        <a href="/" className={LINK}>
          Back to {siteName}
        </a>
      </footer>
    </main>
  )
}
