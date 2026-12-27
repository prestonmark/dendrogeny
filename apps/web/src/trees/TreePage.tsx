import { getRouteApi, Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { startPerson } from '../tree/start-person.ts'
import { DEFAULT_DOWN, DEFAULT_UP } from '../tree/layout.ts'
import { Status } from '../ui.tsx'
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
  return (
    <>
      <PageHeading>Family tree</PageHeading>
      {focusId === undefined ? (
        <>
          <p className="text-quiet">This tree is empty.</p>
          {tree.role === 'owner' && (
            <Link
              to="/trees/$treeId/manage"
              params={{ treeId: tree.treeId }}
              className="self-start text-accent underline underline-offset-4 hover:text-ink"
            >
              Import a GEDCOM file
            </Link>
          )}
        </>
      ) : (
        <Suspense fallback={<Status>Loading the tree…</Status>}>
          <TreeView
            treeId={tree.treeId}
            graph={graph}
            focusId={focusId}
            up={search.up ?? DEFAULT_UP}
            down={search.down ?? DEFAULT_DOWN}
          />
        </Suspense>
      )}
    </>
  )
}

/** Starts fetching the tree view's code, so it's ready when the graph is. */
export function preloadTreeView(): void {
  void loadTreeView()
}
