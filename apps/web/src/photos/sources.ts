import type { SourceList } from '@dendrogeny/domain'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { familyWords } from './all-photos.ts'
import type { Holder } from './links.ts'

const sourcesKey = (treeId: string, treeVersion: number) => ['sources', treeId, treeVersion]

/** Every source in the tree, to choose from (#242). Loaded only when someone is choosing. */
export function useSources(enabled: boolean) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  return useQuery({
    queryKey: sourcesKey(tree.treeId, graph.treeVersion),
    queryFn: () => api.fetchSources(user.accessToken, tree.treeId),
    enabled,
  })
}

/** The titles of a few sources, as their person pages load them. */
export function useSourceTitles(sourceIds: readonly string[]): { id: string; title: string }[] {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const sources = useQueries({
    queries: sourceIds.map((sourceId) => ({
      queryKey: ['source', tree.treeId, sourceId, graph.treeVersion],
      queryFn: () => api.fetchSource(user.accessToken, tree.treeId, sourceId),
    })),
  })
  return sourceIds.map((id, index) => {
    const source = sources[index]
    const title =
      source?.data?.title ?? (source?.isError ? 'Source not available' : 'Loading source…')
    return { id, title }
  })
}

/** What to call something linked, as far as it's known, to say what's wrong with it. */
export function useHolderName(): (holder: Holder) => string | undefined {
  const { tree, graph } = useTree()
  const queryClient = useQueryClient()
  return ({ type, id }) => {
    switch (type) {
      case 'person':
        return graph.people.find((person) => person.id === id)?.name
      case 'family': {
        const words = familyWords(graph, id)
        return words === undefined ? undefined : `The family of ${words}`
      }
      case 'source':
        return queryClient
          .getQueryData<SourceList>(sourcesKey(tree.treeId, graph.treeVersion))
          ?.sources.find((source) => source.id === id)?.title
    }
  }
}
