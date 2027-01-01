import type { HistoryEntryDetail } from '@dendrogeny/domain'
import { useQuery } from '@tanstack/react-query'
import { useFileLinks } from '../photos/file-links.ts'
import { useTree } from '../trees/tree-context.tsx'

/**
 * Which photos and documents a change deleted have lost their files since, which they do after
 * 30 days (ADR 0015), by record ID: then the change can't be undone. Undefined while that's being
 * found out. If it can't be, none are said to have, as saving checks again.
 */
export function useLostFiles(detail: HistoryEntryDetail): ReadonlySet<string> | undefined {
  const { treeId } = useTree().tree
  const links = useFileLinks()
  const deleted = detail.copies.flatMap((copy) =>
    !('unavailable' in copy) &&
    copy.type === 'media' &&
    !copy.after &&
    copy.before &&
    'fileId' in copy.before
      ? [{ id: copy.id, fileId: copy.before.fileId }]
      : [],
  )
  const lost = useQuery({
    queryKey: ['lost-files', treeId, deleted],
    queryFn: async () => {
      const urls = await Promise.all(deleted.map(({ fileId }) => links.get(fileId, 'original')))
      return deleted.filter((_, index) => urls[index] === undefined).map(({ id }) => id)
    },
    enabled: deleted.length > 0,
    retry: false,
    staleTime: 0,
  })
  if (deleted.length > 0 && lost.isPending) return undefined
  return new Set(lost.data)
}
