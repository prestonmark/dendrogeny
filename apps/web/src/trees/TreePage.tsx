import { hasAtLeastRole } from '@dendrogeny/domain'
import { getRouteApi, Link, useLocation } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { EmptyTreePicture } from '../brand/Pictures.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { startPerson } from '../tree/start-person.ts'
import { viewOf } from '../tree/views.ts'
import { LINK, Status } from '../ui.tsx'
import { AddedNotice } from './AddedNotice.tsx'
import { useTree } from './tree-context.tsx'

const route = getRouteApi('/_app/trees/$treeId/')

// The drawing and d3 come in their own file, fetched while the graph loads.
const loadTreeView = () => import('../tree/TreeView.tsx')
const TreeView = lazy(loadTreeView)

/** The tree view, centered on the person in the address, you, or the home person (#85). */
export function TreePage() {
  usePageTitle('Family tree')
  const { tree, graph } = useTree()
  const search = route.useSearch()
  const focusId = startPerson(graph, tree, search.person)
  const added = useLocation({ select: (location) => location.state.addedPersonId })
  const deleted = useLocation({ select: (location) => location.state.deletedPersonName })
  const cloned = useLocation({ select: (location) => location.state.clonedTree })
  return (
    <>
      <PageHeading>Family tree</PageHeading>
      {deleted !== undefined && <Status>{deleted} has been deleted.</Status>}
      {cloned !== undefined && (
        // It looks just like the tree it was copied from, so say which one this is (#219).
        <Status>
          This is your new copy, with {count(cloned.people, 'person', 'people')},{' '}
          {count(cloned.families, 'family', 'families')} and{' '}
          {count(cloned.sources, 'source', 'sources')}. No one else can see it until you invite
          them.
        </Status>
      )}
      {added !== undefined && added === focusId && <AddedNotice key={added} personId={added} />}
      {focusId === undefined ? (
        <>
          <EmptyTreePicture />
          <p className="text-quiet">This tree is empty.</p>
          {hasAtLeastRole(tree.role, 'editor') && (
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <Link
                to="/trees/$treeId/people/new"
                params={{ treeId: tree.treeId }}
                className="inline-flex min-h-11 items-center justify-center self-start rounded-full bg-accent px-5 py-2.5 font-semibold text-on-accent hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Add the first person
              </Link>
              {tree.role === 'owner' && (
                <Link
                  to="/trees/$treeId/manage"
                  params={{ treeId: tree.treeId }}
                  className={`self-start sm:self-center ${LINK}`}
                >
                  Import a GEDCOM file
                </Link>
              )}
            </div>
          )}
        </>
      ) : (
        <Suspense fallback={<Loading>Loading the tree…</Loading>}>
          <TreeView
            treeId={tree.treeId}
            graph={graph}
            focusId={focusId}
            view={viewOf(search.view)}
            up={search.up}
            down={search.down}
            canAddParents={hasAtLeastRole(tree.role, 'editor')}
          />
        </Suspense>
      )}
    </>
  )
}

function count(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`
}

/** Starts fetching the tree view's code, so it's ready when the graph is. */
export function preloadTreeView(): void {
  void loadTreeView()
}
