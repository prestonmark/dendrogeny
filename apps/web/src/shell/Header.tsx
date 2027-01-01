import { hasAtLeastRole, type TreeSummary } from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import { AcornMark, OakMark } from '../brand/Marks.tsx'
import { LeaveDialog } from '../members/LeaveTree.tsx'
import { initialsOf } from './initials.ts'
import { MENU_ITEM, MenuButton } from './MenuButton.tsx'
import { Footer } from './SignInGate.tsx'
import { useMe } from './queries.ts'
import { useServices, useSession } from './services.tsx'

/** The classes for the link at the start of the header, which holds the oak and a name. */
export const BRAND_LINK =
  'inline-flex max-w-full items-center gap-2 rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-header'

/** The oak, then the tree's or the site's name, inside the header's home link (#178). */
export function BrandName({ children }: { children: ReactNode }) {
  return (
    <>
      <OakMark size={28} className="shrink-0 text-mark-on-header" />
      <span className="truncate">{children}</span>
    </>
  )
}

/** The bar along the top: what you're looking at, a place for search, and the menus (#172). */
export function Header({
  brand,
  tree,
  children,
}: {
  /** A link home: to the tree, or to the list of trees. */
  brand: ReactNode
  /** The tree being looked at, for its Tree menu. */
  tree?: TreeSummary
  /** The search box, in a tree (#87). */
  children?: ReactNode
}) {
  return (
    <header className="sticky top-0 z-10 bg-header text-on-header">
      <div className="flex items-center gap-2 px-4 py-2 sm:px-6">
        {/* Room for the oak at least, however little the name gets on a phone. */}
        <div className="min-w-9 flex-1 overflow-hidden text-lg font-semibold">{brand}</div>
        {children}
        {tree && <TreeMenu tree={tree} />}
        <AdminMenu />
        <ProfileMenu />
      </div>
    </header>
  )
}

/** A text button on the header, for the Tree and Admin menus. */
const HEADER_BUTTON =
  'inline-flex min-h-11 shrink-0 items-center rounded-full border border-on-header/60 px-4 font-semibold text-on-header hover:bg-on-header/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-header'

/** The round profile button, filled so it reads as you rather than as another menu. */
const PROFILE_BUTTON =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-on-header font-semibold text-header hover:bg-on-header/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-header'

/** The site admin's pages (ADR 0012), in the Admin menu or, on a phone, the profile menu. */
const ADMIN_LINKS = [
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/trees', label: 'Trees' },
  { to: '/admin/trees/new', label: 'Create a tree for someone' },
] as const

function AdminLinks({ close }: { close: () => void }) {
  return ADMIN_LINKS.map(({ to, label }) => (
    <li key={to}>
      <Link to={to} onClick={close} className={MENU_ITEM}>
        {label}
      </Link>
    </li>
  ))
}

/**
 * The tree being looked at (#172): your trees when you have several, Manage this tree and
 * Members for owners, Photos and documents (#242) and Recent changes (#197) for everyone, Possible duplicates (#201) for owners
 * and editors, Download as GEDCOM (#193) for everyone, Clone this tree (#219) and Create a tree for anyone who owns one, and Leave this tree.
 */
function TreeMenu({ tree }: { tree: TreeSummary }) {
  const [leaving, setLeaving] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const me = useMe()
  const severalTrees = (me.data?.trees.length ?? 0) > 1
  const ownsATree = me.data?.trees.some((each) => each.role === 'owner') ?? false
  return (
    <>
      <MenuButton label="Tree" listLabel="Tree" buttonClassName={HEADER_BUTTON} buttonRef={button}>
        {(close) => (
          <>
            {severalTrees && (
              <li>
                <Link to="/" onClick={close} className={MENU_ITEM}>
                  Your trees
                </Link>
              </li>
            )}
            {tree.role === 'owner' && (
              <>
                <li>
                  <Link
                    to="/trees/$treeId/manage"
                    params={{ treeId: tree.treeId }}
                    onClick={close}
                    className={MENU_ITEM}
                  >
                    Manage this tree
                  </Link>
                </li>
                <li>
                  <Link
                    to="/trees/$treeId/members"
                    params={{ treeId: tree.treeId }}
                    onClick={close}
                    className={MENU_ITEM}
                  >
                    Members
                  </Link>
                </li>
              </>
            )}
            <li>
              <Link
                to="/trees/$treeId/media"
                params={{ treeId: tree.treeId }}
                onClick={close}
                className={MENU_ITEM}
              >
                Photos and documents
              </Link>
            </li>
            <li>
              <Link
                to="/trees/$treeId/history"
                params={{ treeId: tree.treeId }}
                onClick={close}
                className={MENU_ITEM}
              >
                Recent changes
              </Link>
            </li>
            {hasAtLeastRole(tree.role, 'editor') && (
              <li>
                <Link
                  to="/trees/$treeId/duplicates"
                  params={{ treeId: tree.treeId }}
                  onClick={close}
                  className={MENU_ITEM}
                >
                  Possible duplicates
                </Link>
              </li>
            )}
            <li>
              <Link
                to="/trees/$treeId/download"
                params={{ treeId: tree.treeId }}
                onClick={close}
                className={MENU_ITEM}
              >
                Download as GEDCOM
              </Link>
            </li>
            {ownsATree && (
              <>
                <li>
                  <Link
                    to="/trees/$treeId/clone"
                    params={{ treeId: tree.treeId }}
                    onClick={close}
                    className={MENU_ITEM}
                  >
                    Clone this tree
                  </Link>
                </li>
                <li>
                  <Link
                    to="/trees/new"
                    onClick={close}
                    className={`flex items-center gap-2 ${MENU_ITEM}`}
                  >
                    <AcornMark size={18} className="shrink-0 text-accent" />
                    Create a tree
                  </Link>
                </li>
              </>
            )}
            <li>
              <button
                type="button"
                onClick={() => {
                  close()
                  setLeaving(true)
                }}
                className={MENU_ITEM}
              >
                Leave this tree
              </button>
            </li>
          </>
        )}
      </MenuButton>
      {leaving && (
        <LeaveDialog
          tree={tree}
          onClose={() => {
            setLeaving(false)
            button.current?.focus()
          }}
        />
      )}
    </>
  )
}

/** For the site's admin only, from a small screen up; on a phone see ProfileMenu. */
function AdminMenu() {
  const me = useMe()
  if (!me.data?.admin) return null
  return (
    <div data-from-small className="hidden shrink-0 sm:block">
      <MenuButton label="Admin" listLabel="Admin" buttonClassName={HEADER_BUTTON}>
        {(close) => <AdminLinks close={close} />}
      </MenuButton>
    </div>
  )
}

/** Someone's head and shoulders, for the profile button when there are no initials to show. */
function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true" focusable="false">
      <circle cx="12" cy="8" r="4" fill="currentColor" />
      <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" fill="currentColor" />
    </svg>
  )
}

/**
 * You (#172): a round button with your initials (#171), or your email's first letter until you
 * set a name, which screen readers call Your account. Its menu says who's signed in, then
 * Your account, Add a passkey, Help, About and Sign out; on a phone the admin's links too.
 */
function ProfileMenu() {
  const { auth } = useServices()
  const { user, signOut } = useSession()
  const me = useMe()
  const name = me.data?.name
  const initials = initialsOf({ name, email: user.email })
  const signedInAs = name ?? user.email
  return (
    <MenuButton
      label={
        <>
          {initials === undefined ? <PersonIcon /> : <span aria-hidden="true">{initials}</span>}
          <span className="sr-only">Your account</span>
        </>
      }
      listLabel="Your account"
      buttonClassName={PROFILE_BUTTON}
      chevron={false}
    >
      {(close) => (
        <>
          {signedInAs !== undefined && (
            <li className="px-4 py-3 text-sm break-words text-quiet">
              Signed in as <span className="font-semibold text-ink">{signedInAs}</span>
            </li>
          )}
          {me.data?.admin && (
            <li data-phone-only className="mb-1.5 border-b border-line pb-1.5 sm:hidden">
              <p aria-hidden="true" className="px-4 pt-2 text-sm font-semibold text-quiet">
                Admin
              </p>
              <ul aria-label="Admin">
                <AdminLinks close={close} />
              </ul>
            </li>
          )}
          <li>
            <Link to="/account" onClick={close} className={MENU_ITEM}>
              Your account
            </Link>
          </li>
          <li>
            <a href={auth.addPasskeyUrl()} className={MENU_ITEM}>
              Add a passkey
            </a>
          </li>
          <li>
            <Link to="/help" onClick={close} className={MENU_ITEM}>
              Help
            </Link>
          </li>
          <li>
            <Link to="/about" onClick={close} className={MENU_ITEM}>
              About
            </Link>
          </li>
          <li>
            <button
              type="button"
              onClick={() => {
                signOut()
              }}
              className={MENU_ITEM}
            >
              Sign out
            </button>
          </li>
        </>
      )}
    </MenuButton>
  )
}

/**
 * The page's own content, under the header: a reading column, or the whole width for the
 * tree, which is a picture that can be very wide (ADR 0013, #164).
 */
export function Main({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <main
      className={`mx-auto flex w-full flex-1 flex-col gap-6 p-4 sm:p-6 ${wide ? '' : 'max-w-5xl'}`}
    >
      {children}
    </main>
  )
}

/** A signed-in page outside any tree, such as the list of trees. */
export function SitePage({ children }: { children: ReactNode }) {
  const { siteName } = useServices()
  return (
    <div className="flex min-h-dvh flex-col">
      <Header
        brand={
          <Link to="/" className={BRAND_LINK}>
            <BrandName>{siteName}</BrandName>
          </Link>
        }
      />
      <Main>{children}</Main>
      <div className="w-full px-4 pb-4 sm:px-6">
        <Footer />
      </div>
    </div>
  )
}
