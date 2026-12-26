import type { TreeGraph } from '@dendrogeny/domain'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useServices, useSession } from './services.tsx'

export const meKey = ['me'] as const
export const graphKey = (treeId: string) => ['graph', treeId] as const

/** The signed-in person's trees and roles. */
export function useMe() {
  const { api } = useServices()
  const { user } = useSession()
  return useQuery({ queryKey: meKey, queryFn: () => api.fetchMe(user.accessToken) })
}

/**
 * A tree's graph, loaded once and shared by every page (ADR 0010). Checking again sends the
 * copy already held, so an unchanged tree isn't downloaded twice.
 */
export function useGraph(treeId: string, enabled = true) {
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: graphKey(treeId),
    queryFn: () =>
      api.fetchGraph(
        user.accessToken,
        treeId,
        queryClient.getQueryData<TreeGraph>(graphKey(treeId)),
      ),
    enabled,
  })
}
