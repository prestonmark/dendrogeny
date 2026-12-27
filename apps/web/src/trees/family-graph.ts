import { buildFamilyGraph, type FamilyGraph, type TreeGraph } from '@dendrogeny/domain'

/*
 * The family graph for one version of a tree's graph, built once and shared by every page
 * that needs it (ADR 0010). A new tree version comes as a new graph object.
 */
const cache = new WeakMap<TreeGraph, FamilyGraph>()

export function familyGraphOf(graph: TreeGraph): FamilyGraph {
  let family = cache.get(graph)
  if (!family) {
    family = buildFamilyGraph(graph.people, graph.families)
    cache.set(graph, family)
  }
  return family
}
