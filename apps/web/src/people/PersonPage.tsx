import { getRouteApi, Link } from '@tanstack/react-router'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'

const route = getRouteApi('/_app/trees/$treeId/people/$personId')

/** A person's page (#86); for now, their name and life dates from the graph. */
export function PersonPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? 'Person' : 'Person not found')

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-stone-600">No one in this tree has this address.</p>
        <Link
          to="/trees/$treeId"
          params={{ treeId: tree.treeId }}
          className="self-start text-stone-900 underline underline-offset-2"
        >
          Back to the tree
        </Link>
      </>
    )
  }

  const life = [person.birth?.date, person.death?.date]
  return (
    <>
      <PageHeading>{person.name || 'No name recorded'}</PageHeading>
      {(life[0] ?? life[1]) !== undefined && (
        <p className="text-stone-600">{life.map((date) => date ?? '?').join(' – ')}</p>
      )}
      <Link
        to="/trees/$treeId"
        params={{ treeId: tree.treeId }}
        search={{ person: person.id }}
        className="self-start text-stone-900 underline underline-offset-2"
      >
        Show in tree
      </Link>
    </>
  )
}
