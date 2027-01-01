import type { ReactNode } from 'react'
import { LINK } from './ui.tsx'

/** When the policy text below last changed. Update it with every change to the text. */
export const PRIVACY_POLICY_UPDATED = '31 December 2026'

/**
 * The privacy policy, public so Google's consent screen can link to it (#17). Keep it true
 * as features are added.
 */
export function PrivacyPolicy({
  siteName,
  contactEmail,
}: {
  siteName: string
  contactEmail: string
}) {
  const contact = (
    <a href={`mailto:${contactEmail}`} className={LINK}>
      {contactEmail}
    </a>
  )

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 text-ink">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Privacy</h1>
        <p className="text-sm text-quiet">Last updated {PRIVACY_POLICY_UPDATED}</p>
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
            Photos and PDFs that members add, with their titles, dates, places and notes, smaller
            copies of each photo, and the main photo chosen for a person. A photo&apos;s hidden
            details, including where it was taken, are removed before it&apos;s sent. The date it
            was taken stays. A PDF is kept as it is, with any hidden details it has, such as its
            author.
          </li>
          <li>
            For each member: your email address, your name if you sign in with Google, the name you
            choose on Your account if you set one, your role (owner, editor or viewer), and when you
            were invited and first signed in. If you add a passkey, the sign-in service keeps its
            public key.
          </li>
          <li>
            A history of each tree: who changed which records, when, and what they held before and
            after. It&apos;s kept as long as the tree is, even if it&apos;s cleared, and deleted
            with it. An owner can remove what it holds about a person, family, source, photo or
            document.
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
          Every member can see and download the tree&apos;s photos and documents. Owners of a tree
          see the email address and role of each of its members. Any member can download the whole
          tree as a GEDCOM file, for other genealogy programs or as a backup. That file names the
          photos and documents but doesn&apos;t hold them. A member who owns a tree can also clone
          this one into a new tree of their own, which only they and the people they invite can see.
          Every member of a tree can see its history, with the name each member chose on Your
          account.
        </p>
        <p>
          The person who runs {siteName} can see every member&apos;s email address and which trees
          they belong to, so they can look after accounts. They see what&apos;s in a tree only as a
          member of it, which its owners can see.
        </p>
        <p>
          We don&apos;t sell or share anyone&apos;s details. There are no ads, no analytics and no
          tracking cookies.
        </p>
      </Section>

      <Section title="Where it's kept">
        <p>
          With Amazon Web Services in the United States, encrypted when stored and when sent.
          Backups are kept for up to 35 days.
        </p>
        <p>
          A file you import is deleted once it&apos;s been read. If it&apos;s being merged into a
          tree that already has people in it, it&apos;s kept while you review it, for up to a week.
        </p>
      </Section>

      <Section title="Changing or removing details">
        <p>
          To stop being a member of a tree, choose Tree at the top, then Leave this tree. If you
          leave your only tree, your account is deleted too.
        </p>
        <p>
          To change or clear the name the site shows for you, choose your initials at the top right,
          then Your account.
        </p>
        <p>
          To delete your account, choose your initials at the top right, then Your account. You
          leave every tree, and any tree where you&apos;re the only member is deleted with it.
        </p>
        <p>
          A photo or document that&apos;s deleted can be put back by an owner or editor for 30 days.
          Then its file is deleted too, and stays in backups for up to 35 more days. To delete the
          file sooner, an owner can remove the deleted photo&apos;s history, which deletes it at
          once, except from backups. The files also go at once when a tree is cleared or deleted.
        </p>
        <p>
          To have your own details or a relative&apos;s corrected, or removed from the tree and its
          history, email {contact}. Removed details disappear from backups within 35 days. If a
          member has cloned the tree, they have to be removed from each copy separately.
        </p>
      </Section>

      <Section title="Changes to this policy">
        <p>If this policy changes, the date at the top changes too.</p>
      </Section>

      <footer className="border-t border-line pt-4 text-sm">
        <a href="/" className={LINK}>
          Back to {siteName}
        </a>
      </footer>
    </main>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold text-ink">{title}</h2>
      {children}
    </section>
  )
}
