import { getRouteApi, Link } from '@tanstack/react-router'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { lifeYears } from './life-years.ts'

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
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link
          to="/trees/$treeId"
          params={{ treeId: tree.treeId }}
          className="self-start text-accent underline underline-offset-4 hover:text-ink"
        >
          Back to the tree
        </Link>
      </>
    )
  }

  const years = lifeYears(person)
  return (
    <>
      <PageHeading>{person.name || 'No name recorded'}</PageHeading>
      {years !== undefined && <p className="text-lg text-quiet">{years}</p>}
      <Link
        to="/trees/$treeId"
        params={{ treeId: tree.treeId }}
        search={{ person: person.id }}
        className="self-start text-accent underline underline-offset-4 hover:text-ink"
      >
        Show in tree
      </Link>
    </>
  )
}
