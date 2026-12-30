import type { TreeSummary } from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AcornMark, OakMark } from '../brand/Marks.tsx'
import { LeaveDialog } from '../members/LeaveTree.tsx'
import { Footer } from './SignInGate.tsx'
import { useMe } from './queries.ts'
import { useServices, useSession } from './services.tsx'

const menuItem =
  'block min-h-11 w-full rounded-xl px-4 py-3 text-left font-medium text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-focus'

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

/** The bar along the top: what you're looking at, a place for search, and the menu. */
export function Header({
  brand,
  tree,
  children,
}: {
  /** A link home: to the tree, or to the list of trees. */
  brand: ReactNode
  /** The tree being looked at, for the menu. */
  tree?: TreeSummary
  /** The search box, in a tree (#87). */
  children?: ReactNode
}) {
  return (
    <header className="sticky top-0 z-10 bg-header text-on-header">
      <div className="flex items-center gap-2 px-4 py-2 sm:px-6">
        <div className="min-w-0 flex-1 text-lg font-semibold">{brand}</div>
        {children}
        <Menu tree={tree} />
      </div>
    </header>
  )
}

/**
 * A button that shows and hides a list of links: the disclosure pattern rather than an ARIA
 * menu, so links behave as links. Escape closes it and returns focus to the button.
 */
function Menu({ tree }: { tree: TreeSummary | undefined }) {
  const [open, setOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const { auth } = useServices()
  const { signOut } = useSession()
  const me = useMe()
  const severalTrees = (me.data?.trees.length ?? 0) > 1
  const ownsATree = me.data?.trees.some((each) => each.role === 'owner') ?? false

  const close = () => {
    setOpen(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return
    close()
    button.current?.focus()
  }

  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((was) => !was)
        }}
        className="min-h-11 rounded-full border border-on-header/60 px-4 font-semibold text-on-header hover:bg-on-header/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-header"
      >
        Menu
      </button>
      {open && (
        <nav
          id={listId}
          aria-label="Menu"
          className="absolute right-0 mt-2 w-64 rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-lg"
        >
          <ul>
            {tree && severalTrees && (
              <li>
                <Link to="/" onClick={close} className={menuItem}>
                  Your trees
                </Link>
              </li>
            )}
            {tree?.role === 'owner' && (
              <li>
                <Link
                  to="/trees/$treeId/manage"
                  params={{ treeId: tree.treeId }}
                  onClick={close}
                  className={menuItem}
                >
                  Manage this tree
                </Link>
              </li>
            )}
            {tree?.role === 'owner' && (
              <li>
                <Link
                  to="/trees/$treeId/members"
                  params={{ treeId: tree.treeId }}
                  onClick={close}
                  className={menuItem}
                >
                  Members
                </Link>
              </li>
            )}
            {ownsATree && (
              <li>
                <Link
                  to="/trees/new"
                  onClick={close}
                  className={`flex items-center gap-2 ${menuItem}`}
                >
                  <AcornMark size={18} className="shrink-0 text-accent" />
                  Create a tree
                </Link>
              </li>
            )}
            {me.data?.admin && (
              <li>
                <Link to="/admin" onClick={close} className={menuItem}>
                  Admin
                </Link>
              </li>
            )}
            <li>
              <Link to="/account" onClick={close} className={menuItem}>
                Your account
              </Link>
            </li>
            <li>
              <a href={auth.addPasskeyUrl()} className={menuItem}>
                Add a passkey
              </a>
            </li>
            <li>
              <Link to="/help" onClick={close} className={menuItem}>
                Help
              </Link>
            </li>
            {tree && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    setLeaving(true)
                  }}
                  className={menuItem}
                >
                  Leave this tree
                </button>
              </li>
            )}
            <li>
              <button
                type="button"
                onClick={() => {
                  signOut()
                }}
                className={menuItem}
              >
                Sign out
              </button>
            </li>
          </ul>
        </nav>
      )}
      {tree && leaving && (
        <LeaveDialog
          tree={tree}
          onClose={() => {
            setLeaving(false)
            button.current?.focus()
          }}
        />
      )}
    </div>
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
