import type { ReactNode } from 'react'
import { usePageTitle } from '../shell/page.tsx'
import { useServices } from '../shell/services.tsx'
import { connectorLook, DASHES } from '../tree/drawing.ts'
import { LINK } from '../ui.tsx'
import { AddRelativesPicture, OptionsPicture, TapToCenterPicture } from './HelpPictures.tsx'

/**
 * The getting-started guide (#126): public, like the privacy policy, so the invitation email
 * can link to it. Each section names the buttons as the app shows them; keep it true when
 * they change. Owners' tools get only a pointer, since they find them on the Manage page.
 */
export function HelpPage() {
  const { siteName, contactEmail } = useServices()
  usePageTitle('Help')

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 text-ink">
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        Getting started with {siteName}
      </h1>

      <p>
        {siteName} is a private family tree for invited relatives. This page explains how to sign in
        and find your way around.
      </p>

      <Section title="Signing in">
        <p>
          Choose Sign in and enter the email address your invitation was sent to. We email you a
          code to type in: there&apos;s no password. If it&apos;s a Google address, you can sign in
          with Google instead.
        </p>
        <p>
          To sign in faster next time with your fingerprint, face or device PIN, choose your
          initials at the top right, then Add a passkey.
        </p>
      </Section>

      <Section title="Finding yourself">
        <p>
          Search for your name, open your page, then choose More and This is me. The tree then opens
          on you, and How are we related? starts from you.
        </p>
        <p>
          If you choose the wrong person, choose Undo, or This isn&apos;t me under More on their
          page.
        </p>
      </Section>

      <Section title="Reading the tree">
        <p>
          The tree is centered on one person, and opens on Whole family: their parents and
          grandparents above them, their brothers and sisters, aunts, uncles and cousins beside
          them, and their children and grandchildren below, each with their partners. Choose
          Hourglass above the tree to see just the direct line, further back: parents, grandparents
          and great-grandparents above, and children below. Choose Whole family to go back.
        </p>
        <p>
          Partners sit side by side, and someone with two partners sits between them. Each
          couple&apos;s children hang from a line that drops from between the two of them, so you
          can see which partner each child is from. The line down to each child shows how
          they&apos;re linked:
        </p>
        <LineKey />
        <p>
          When a child is linked to their two parents in different ways, the line&apos;s label names
          the parent, such as &ldquo;adopted by&rdquo; and their name.
        </p>
        <p>
          In Whole family, each couple in the direct line sits side by side with nobody between
          them. So some children are left out, such as a grandmother&apos;s children by a later
          marriage, and a tag such as &ldquo;2 more&rdquo; below their parents says how many. Center
          the tree on either parent to see them.
        </p>
        <p>
          Tap someone to center the tree on them, and tap them again to open their page. Drag or
          pinch to move around, or use Zoom in, Zoom out and Center. To see further back or further
          down, or fewer generations, choose Options above the tree, then More or Fewer under
          Generations above or Generations below. Whole family shows up to 4 generations each way,
          and the Hourglass up to 10.
        </p>
        <p>
          Someone with a main photo has it in their box. To see the tree without photos, choose
          Options, then clear Show photos. This browser remembers your choice.
        </p>
        <TapToCenterPicture />
        <p>
          With a keyboard, the arrow keys move between relatives, Space centers the tree on the
          person selected and Enter opens their page.
        </p>
      </Section>

      <Section title="Searching">
        <p>
          Type part of a name into the Search people box at the top of the page, then choose the
          person to open their page.
        </p>
      </Section>

      <Section title="How are we related?">
        <p>
          On someone&apos;s page, choose How are we related? to see how they&apos;re related to you,
          and the people who link you. You can change either person to compare any two.
        </p>
      </Section>

      <Section title="Printing and saving">
        <p>
          Choose Options above the tree, then Print or Save as image to keep a copy of the
          generations shown, centered on the same person. Both include main photos, unless you have
          cleared Show photos. Print from here rather than from your browser&apos;s menu, which can
          leave out photos that haven&apos;t loaded yet.
        </p>
        <OptionsPicture />
      </Section>

      <Section title="Adding relatives">
        <p>
          Editors and owners can add to the tree. In the Family section of someone&apos;s page,
          choose Add a parent, Add a partner, Add a child with one of their partners, or Add a
          brother or sister. In the tree, an Add a parent box marks a parent who isn&apos;t recorded
          yet.
        </p>
        <AddRelativesPicture />
        <p>
          To correct someone&apos;s details, choose Edit on their page. If a relative is already in
          the tree but not linked, choose More, then Family links to link them instead of adding
          them again.
        </p>
      </Section>

      <Section title="Photos and documents">
        <p>
          Editors and owners can add photos and PDFs, up to 25 MB each. On someone&apos;s page,
          choose Add photos or documents. You can give each one a title, a date, a place and notes.
          If someone else is in a photo, type their name under Who else is in it? and it shows on
          their page too. To show one with a couple, or with a source such as a parish register,
          choose Link a family or source.
        </p>
        <p>
          To give someone a main photo, use Choose a main photo on their page: pick one of their
          photos and move the square over their face. It shows beside their name and in the tree.
        </p>
        <p>
          To see every photo and document in the tree, choose Tree at the top, then Photos and
          documents. Open one to see it in full or download it. Editors and owners can also choose
          Edit, to change its details or who is linked to it, or Delete, which takes it off everyone
          it&apos;s linked to. Owners and editors can put it back for 30 days: open the change under
          Recent changes and choose Undo this change. After that the file is gone.
        </p>
        <p>
          A photo&apos;s hidden details, including where it was taken, are removed before it&apos;s
          sent, except the date it was taken. A PDF is added as it is, so it may have hidden details
          of its own, such as its author.
        </p>
        <p>
          Please keep your originals. This tree shouldn&apos;t be the only place they&apos;re kept.
        </p>
      </Section>

      <Section title="Merging someone entered twice">
        <p>
          Editors and owners can make two records of one person into one. Choose Tree at the top,
          then Possible duplicates, to see people who look alike and why. Choose Merge to compare
          two of them, or Not the same person to stop them being suggested. To merge someone who
          isn&apos;t listed, choose More on their page, then Merge with….
        </p>
        <p>
          Merging keeps the names, events, facts, notes, sources and family links of both. If the
          two disagree on their sex, birth or death, you choose which is right. If it was a mistake,
          open the change under Recent changes and choose Undo this change.
        </p>
      </Section>

      <Section title="Seeing what changed">
        <p>
          The tree keeps a history of its changes: choose Tree at the top, then Recent changes. It
          shows who added, edited or deleted each person, family and source, and when, as well as
          imports, downloads and changes to the tree&apos;s members. Open a change to see what it
          changed, field by field.
        </p>
        <p>
          To see every change to one person, open their page and choose More, then History. A person
          who has been deleted keeps their history: open the change that deleted them, then their
          name.
        </p>
        <p>
          Owners and editors can put things back. Open a change and choose Undo this change to
          reverse everything it did: someone deleted comes back with their family links, though not
          as the tree&apos;s home person or as &ldquo;This is me&rdquo;. It can&apos;t be undone if
          anything it touched has changed since. To go back to one earlier version of a person, open
          their History and choose Restore this version. Imports, clearing the tree and changes to
          members can&apos;t be undone.
        </p>
        <p>
          Everyone in the tree can see its history, including the name you chose for yourself.
          It&apos;s kept for as long as the tree is, even after the tree is cleared.
        </p>
        <p>
          If someone asks for their details to be removed, an owner can also remove them from the
          history: open the person&apos;s History and choose Remove this history. Delete the person
          first, or the deletion will keep a copy of them. Families, sources, photos and documents
          have the same button on the page of a change to them. The history still shows who made
          each change, and when, but those changes can no longer be undone.
        </p>
      </Section>

      <Section title="Downloading a copy">
        <p>
          Anyone in the tree can download it as a GEDCOM file, which other genealogy programs can
          open: choose Tree at the top, then Download as GEDCOM. It&apos;s also a good backup.
        </p>
        <p>
          The file names the tree&apos;s photos and documents, but doesn&apos;t hold them. To keep a
          copy of one, open it and choose Download.
        </p>
        <p>
          The file holds living relatives&apos; names, dates and places, so share it only with
          people you trust.
        </p>
      </Section>

      <Section title="Cloning a tree">
        <p>
          If you own a tree, you can clone any tree you&apos;re in, to try something out or to start
          a branch of your own: choose Tree at the top, then Clone this tree. You get a new tree
          with a copy of its people, families, sources, photos and documents, which only you can see
          until you invite someone.
        </p>
        <p>
          The tree&apos;s members, &quot;This is me&quot; links and history aren&apos;t copied.
          Changes to one don&apos;t reach the other.
        </p>
      </Section>

      <Section title="Looking after a tree">
        <p>
          Owners can invite relatives, change their roles, import a GEDCOM file and rename the tree:
          choose Tree at the top, then Manage this tree.
        </p>
        <p>
          A file imported into a tree with people in it is compared with them first. Nothing changes
          until you have said who is the same person and applied it. People you match gain what the
          file adds, and anyone else is added as new. Where facts differ, the tree&apos;s stay, and
          the report lists them.
        </p>
        <p>
          Importing a file doesn&apos;t add any photos, as a GEDCOM file only names them. Add them
          on people&apos;s pages.
        </p>
      </Section>

      <Section title="Questions">
        <p>
          Email{' '}
          <a href={`mailto:${contactEmail}`} className={LINK}>
            {contactEmail}
          </a>
          . To read how we look after your details, see{' '}
          <a href="/privacy" className={LINK}>
            Privacy
          </a>
          .
        </p>
      </Section>

      <footer className="border-t border-line pt-4 text-sm">
        <a href="/" className={LINK}>
          Back to {siteName}
        </a>
      </footer>
    </main>
  )
}

/** The kinds of line, drawn as the tree draws them and named in words. */
const LINES = [
  { pattern: connectorLook('birth').pattern, text: 'Solid: a birth parent' },
  { pattern: connectorLook('adopted').pattern, text: 'Dashed: adopted or foster' },
  { pattern: connectorLook('step').pattern, text: 'Dotted: step, other, or not recorded' },
] as const

function LineKey() {
  return (
    <ul aria-label="Kinds of line" className="flex flex-col gap-2">
      {LINES.map(({ pattern, text }) => (
        <li key={pattern} className="flex items-center gap-3">
          <svg width="48" height="12" aria-hidden="true" className="shrink-0">
            <line
              x1="2"
              y1="6"
              x2="46"
              y2="6"
              strokeDasharray={DASHES[pattern]}
              className="stroke-quiet stroke-[1.5]"
            />
          </svg>
          {text}
        </li>
      ))}
    </ul>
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
