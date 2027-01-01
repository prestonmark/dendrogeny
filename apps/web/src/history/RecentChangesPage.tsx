import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Loading } from '../brand/Loading.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button, LINK } from '../ui.tsx'
import { ChangePhotos } from './ChangePhotos.tsx'
import { Summary } from './Summary.tsx'
import { actorWords, entrySummary, formatWhen } from './words.ts'

export const historyKey = (treeId: string) => ['history', treeId] as const

/**
 * The tree's Recent changes (#197, ADR 0014), for every member: who changed what, and when,
 * newest first, a page at a time. Read afresh each time it's opened.
 */
export function RecentChangesPage() {
  usePageTitle('Recent changes')
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const history = useInfiniteQuery({
    queryKey: historyKey(tree.treeId),
    queryFn: ({ pageParam }) => api.fetchHistory(user.accessToken, tree.treeId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const entries = history.data?.pages.flatMap((page) => page.entries) ?? []

  return (
    <>
      <PageHeading>Recent changes</PageHeading>
      <p className="text-quiet">
        Every member of the tree can see who changed what, and when. Open a change to see what it
        changed.
      </p>
      {history.isPending ? (
        <Loading>Loading changes…</Loading>
      ) : history.isError && entries.length === 0 ? (
        <LoadError
          error={history.error}
          what="the changes"
          onRetry={() => void history.refetch()}
        />
      ) : entries.length === 0 ? (
        <p className="text-ink">No changes have been recorded yet.</p>
      ) : (
        <>
          <ul aria-label="Recent changes" className="flex flex-col gap-3">
            {entries.map((entry) => (
              <li
                key={entry.entryId}
                className="flex flex-col gap-1 rounded-2xl border border-line bg-surface p-4"
              >
                <p className="font-semibold text-ink">{actorWords(entry.by)}</p>
                <p className="text-ink">
                  <Summary treeId={tree.treeId} parts={entrySummary(entry, graph)} />
                </p>
                {entry.kind === 'edit' && <ChangePhotos media={entry.media} />}
                <p className="text-sm">
                  <Link
                    to="/trees/$treeId/history/$entryId"
                    params={{ treeId: tree.treeId, entryId: entry.entryId }}
                    className={LINK}
                  >
                    <time dateTime={entry.at}>{formatWhen(entry.at)}</time>
                  </Link>
                </p>
              </li>
            ))}
          </ul>
          {history.isFetchNextPageError && (
            <LoadError
              error={history.error}
              what="more changes"
              onRetry={() => void history.fetchNextPage()}
            />
          )}
          {history.hasNextPage && !history.isFetchNextPageError && (
            <div className="self-start">
              <Button
                variant="secondary"
                disabled={history.isFetchingNextPage}
                onClick={() => void history.fetchNextPage()}
              >
                {history.isFetchingNextPage ? 'Loading…' : 'Show more'}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}
