import type { MediaList, MediaSummary, TreeGraph } from '@dendrogeny/domain'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { listOf, NO_NAME } from '../people/relative-words.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { familiesIn, familyWords } from './all-photos.ts'

/** The tree's photos and documents, loaded only once a page has some to show. */
export function useMedia(enabled = true) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const queryClient = useQueryClient()
  const queryKey = ['media', tree.treeId, graph.treeVersion]
  return useQuery({
    queryKey,
    queryFn: () =>
      api.fetchMedia(user.accessToken, tree.treeId, queryClient.getQueryData<MediaList>(queryKey)),
    // Those already shown stay while a change is loaded.
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** The people linked to it who are in the tree, by name, with whoever's page it's on first. */
export function peopleIn(
  { people = [] }: MediaSummary,
  graph: TreeGraph,
  first?: string,
): { id: string; name: string }[] {
  const linked = new Set(people)
  return graph.people
    .filter(({ id }) => linked.has(id))
    .map(({ id, name }) => ({ id, name: name || NO_NAME }))
    .sort(
      (a, b) =>
        Number(b.id === first) - Number(a.id === first) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
}

/** What a photo is of, for someone who can't see it. */
export function photoDescription(photo: MediaSummary, graph: TreeGraph, first?: string): string {
  const names = peopleIn(photo, graph, first).map(({ name }) => name)
  if (names.length > 0) return `Photo of ${listOf(names)}`
  const [family] = familiesIn(photo, graph)
  const words = family === undefined ? undefined : familyWords(graph, family)
  return words === undefined ? 'Photo' : `Photo of the family: ${words}`
}
