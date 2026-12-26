import type { TreeGraph, TreeSummary } from '@dendrogeny/domain'

/**
 * The person the tree view opens on (ADR 0010): the one in the address, then you ("This is
 * me"), then the tree's home person, then the first person in the graph. A link to someone no
 * longer in the tree counts as unset. Undefined only for an empty tree.
 */
export function startPerson(
  graph: TreeGraph,
  tree: Pick<TreeSummary, 'personId' | 'homePersonId'>,
  requested: string | undefined,
): string | undefined {
  const inTree = (id: string | undefined) =>
    id !== undefined && graph.people.some((person) => person.id === id)
  return [requested, tree.personId, tree.homePersonId].find(inTree) ?? graph.people[0]?.id
}
