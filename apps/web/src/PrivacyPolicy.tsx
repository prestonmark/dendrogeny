import type { ReactNode } from 'react'

/** When the policy text below last changed. Update it with every change to the text. */
export const PRIVACY_POLICY_UPDATED = '25 December 2026'

/**
 * The privacy policy, public so Google's consent screen can link to it (#17). Keep it true
 * as features are added: photo uploads, for example, will need a line.
 */
export function PrivacyPolicy({
  siteName,
  contactEmail,
}: {
  siteName: string
  contactEmail: string
}) {
  const contact = (
    <a href={`mailto:${contactEmail}`} className="underline underline-offset-2">
      {contactEmail}
    </a>
  )

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 text-stone-700">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
          Privacy
        </h1>
        <p className="text-sm text-stone-600">Last updated {PRIVACY_POLICY_UPDATED}</p>
      </header>

      <p>
        {siteName} is a private family tree. Only people who have been invited can sign in and see
        it.
      </p>

      <Section title="What we keep">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            The family tree: the names, dates, places, relationships, notes and sources that members
            add or import.
          </li>
          <li>
            For each member: your email address, your name if you sign in with Google, and your role
            (owner, editor or viewer). If you add a passkey, the sign-in service keeps its public
            key.
          </li>
        </ul>
      </Section>

      <Section title="Signing in with Google">
        <p>
          If you sign in with Google, we receive only your email address, whether Google has
          verified it, and your name. We use them only to sign you in. We never share them or use
          them for anything else.
        </p>
      </Section>

      <Section title="Who can see it">
        <p>
          Only invited members of the tree. Owners and editors can change it; viewers can only look.
          We don&apos;t sell or share anyone&apos;s details. There are no ads, no analytics and no
          tracking cookies.
        </p>
      </Section>

      <Section title="Where it's kept">
        <p>
          With Amazon Web Services in the United States, encrypted when stored and when sent.
          Backups are kept for up to 35 days.
        </p>
      </Section>

      <Section title="Changing or removing details">
        <p>
          To have your own details or a relative&apos;s corrected or removed from the tree, or to
          stop being a member, email {contact}. Removed details disappear from backups within 35
          days.
        </p>
      </Section>

      <Section title="Changes to this policy">
        <p>If this policy changes, the date at the top changes too.</p>
      </Section>

      <footer className="border-t border-stone-200 pt-4 text-sm">
        <a href="/" className="underline underline-offset-2 hover:text-stone-900">
          Back to {siteName}
        </a>
      </footer>
    </main>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-medium text-stone-900">{title}</h2>
      {children}
    </section>
  )
}
