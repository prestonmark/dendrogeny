import {
  indexPeople,
  type PeopleIndex,
  type TreeGraph,
  type TreeGraphPerson,
} from '@dendrogeny/domain'

/** The search index and people by ID, for one version of a tree's graph. */
export interface IndexedTree {
  index: PeopleIndex
  people: ReadonlyMap<string, TreeGraphPerson>
}

/*
 * Built once per graph and shared by every search box (ADR 0010). A new tree version comes
 * as a new graph object, and the old one's index goes with it.
 */
const cache = new WeakMap<TreeGraph, IndexedTree>()

export function peopleIndex(graph: TreeGraph): IndexedTree {
  let indexed = cache.get(graph)
  if (!indexed) {
    indexed = {
      index: indexPeople(graph),
      people: new Map(graph.people.map((person) => [person.id, person])),
    }
    cache.set(graph, indexed)
  }
  return indexed
}
