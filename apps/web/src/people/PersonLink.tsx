import { Link } from '@tanstack/react-router'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { lifeYears } from './life-years.ts'

/** A link to someone's page, by name, with their life years unless left out. */
export function PersonLink({ personId, years = true }: { personId: string; years?: boolean }) {
  const { tree, graph } = useTree()
  const person = graph.people.find((candidate) => candidate.id === personId)
  const span = years && person ? lifeYears(person) : undefined
  return (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId: tree.treeId, personId }}
      className={LINK}
    >
      {person?.name || 'No name recorded'}
      {span !== undefined && <span className="font-normal text-quiet">, {span}</span>}
    </Link>
  )
}
