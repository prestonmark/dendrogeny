import { Link } from '@tanstack/react-router'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useTree } from './tree-context.tsx'

function count(n: number, one: string, many: string) {
  return `${String(n)} ${n === 1 ? one : many}`
}

/** The tree view goes here (#85); for now, what the tree holds. */
export function TreePage() {
  usePageTitle('Family tree')
  const { tree, graph } = useTree()
  return (
    <>
      <PageHeading>Family tree</PageHeading>
      {graph.people.length === 0 ? (
        <>
          <p className="text-stone-600">This tree is empty.</p>
          {tree.role === 'owner' && (
            <Link
              to="/trees/$treeId/manage"
              params={{ treeId: tree.treeId }}
              className="self-start text-stone-900 underline underline-offset-2"
            >
              Import a GEDCOM file
            </Link>
          )}
        </>
      ) : (
        <p className="text-stone-600">
          {count(graph.people.length, 'person', 'people')} and{' '}
          {count(graph.families.length, 'family', 'families')}.
        </p>
      )}
    </>
  )
}
