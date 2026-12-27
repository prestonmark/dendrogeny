import { getRouteApi, Link, useLocation } from '@tanstack/react-router'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { Status } from '../ui.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { lifeYears } from './life-years.ts'
import { PersonActions } from './PersonActions.tsx'
import { PersonDetails } from './PersonDetails.tsx'

const route = getRouteApi('/_app/trees/$treeId/people/$personId')

/**
 * A person's page (#86): their name and life years from the graph at once, then their names,
 * timeline, facts, family, notes and sources. Raw GEDCOM is never shown.
 */
export function PersonPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  usePageTitle(person ? 'Person' : 'Person not found')
  const saved = useLocation({ select: (location) => location.state.savedPersonId })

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
      <div className="flex flex-col gap-1">
        <PageHeading>{person.name || 'No name recorded'}</PageHeading>
        {years !== undefined && <p className="text-lg text-quiet">{years}</p>}
      </div>
      {saved === person.id && <Status>Your changes are saved.</Status>}
      {/* Keyed so that nothing, such as an undo, carries over to the next person. */}
      <PersonActions key={`actions-${person.id}`} personId={person.id} />
      <PersonDetails key={`details-${person.id}`} person={person} />
    </>
  )
}
