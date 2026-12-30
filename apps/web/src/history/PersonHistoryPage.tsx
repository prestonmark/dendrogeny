import type { HistoryCopy, RecordChange, RecordHistoryPage } from '@dendrogeny/domain'
import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { NO_NAME } from '../people/relative-words.ts'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button, LINK } from '../ui.tsx'
import { copyLines, type NameLookup } from './difference-words.ts'
import { copiedPersonName, useNameLookup } from './record-lookup.ts'
import { Summary } from './Summary.tsx'
import { actorWords, entrySummary, formatWhen, memberWords } from './words.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/history')

/**
 * How long to wait for a change still being saved: the history function saves copies from the
 * table's stream, usually within a second (ADR 0014).
 */
const SAVING_MS = 2 * 60 * 1000
/** How often to look again while waiting. */
const SAVING_CHECK_MS = 2000

/** Whether the person's current version is newer than the latest change listed. */
function isBehind(
  data: InfiniteData<RecordHistoryPage> | undefined,
  version: number | undefined,
): boolean {
  if (data === undefined || version === undefined) return false
  return version > (data.pages[0]?.changes[0]?.after?.version ?? 1)
}

/**
 * A person's history (#214, ADR 0014), for every member: each change to them, newest first, a
 * page at a time, with what changed in their fields. Someone since deleted keeps theirs, shown
 * by their name in the latest copy.
 *
 * The history only lists changes whose copies have been saved. While the person's current
 * version is newer than the latest one listed, the page looks again every 2 seconds, for up to
 * 2 minutes. Someone imported and never edited is at version 1 with nothing listed.
 */
export function PersonHistoryPage() {
  const { personId } = route.useParams()
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const { treeId } = tree
  const now = graph.people.find((person) => person.id === personId)

  const current = useQuery({
    // Shared with the person's page, which has usually read them already.
    queryKey: ['person', treeId, personId, graph.treeVersion],
    queryFn: () => api.fetchPerson(user.accessToken, treeId, personId),
    enabled: now !== undefined,
  })
  const version = now === undefined ? undefined : current.data?.version
  const [gaveUp, setGaveUp] = useState(false)
  const history = useInfiniteQuery({
    queryKey: ['person-history', treeId, personId],
    queryFn: ({ pageParam }) =>
      api.fetchPersonHistory(user.accessToken, treeId, personId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      !gaveUp && isBehind(query.state.data, version) ? SAVING_CHECK_MS : false,
  })
  const changes = useMemo(
    () => history.data?.pages.flatMap((page) => page.changes) ?? [],
    [history.data],
  )
  const latest = history.data?.pages[0]?.changes[0]
  const behind = isBehind(history.data, version)
  const waiting = behind && !gaveUp

  useEffect(() => {
    if (!behind) return
    const timer = setTimeout(() => {
      setGaveUp(true)
    }, SAVING_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [behind])

  const copies = useMemo(
    () =>
      changes.map(
        (change) =>
          ({
            type: 'person',
            id: personId,
            before: change.before,
            after: change.after,
          }) as HistoryCopy,
      ),
    [changes, personId],
  )
  const lookup = useNameLookup(copies, graph)

  const notFound = now === undefined && history.isSuccess && changes.length === 0
  usePageTitle(notFound ? 'Person not found' : 'History')

  if (notFound) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link to="/trees/$treeId" params={{ treeId }} className={`${LINK} self-start`}>
          Back to the tree
        </Link>
      </>
    )
  }

  let name: string | undefined
  if (now) {
    name = now.name || NO_NAME
  } else if (latest) {
    const record = latest.after ?? latest.before
    name = `${copiedPersonName(record && 'names' in record ? record.names : undefined)} (deleted)`
  }

  return (
    <>
      {name !== undefined && (
        <div className="flex flex-col gap-1">
          <PageHeading>{`History of ${name}`}</PageHeading>
          {latest && (
            <p className="text-quiet">
              {`Last changed by ${memberWords(latest.entry.by)} on ${formatWhen(latest.entry.at)}`}
            </p>
          )}
        </div>
      )}
      {history.isPending ? (
        <Loading>Loading the history…</Loading>
      ) : history.isError && changes.length === 0 ? (
        <>
          {name === undefined && <PageHeading>History</PageHeading>}
          <LoadError
            error={history.error}
            what="the history"
            onRetry={() => void history.refetch()}
          />
        </>
      ) : (
        <>
          {waiting && <Loading>The latest change is still being saved…</Loading>}
          {behind && gaveUp && (
            <p className="text-quiet">
              The latest change to this person isn&apos;t in the history yet.
            </p>
          )}
          {changes.length === 0 && !behind && (
            <p className="text-ink">No changes to this person have been recorded yet.</p>
          )}
          {changes.length > 0 && (
            <ul aria-label="Changes" className="flex flex-col gap-3">
              {changes.map((change, index) => (
                <Change
                  key={change.entry.entryId}
                  change={change}
                  copy={copies[index]}
                  lookup={lookup}
                />
              ))}
            </ul>
          )}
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
      {now ? (
        <Link
          to="/trees/$treeId/people/$personId"
          params={{ treeId, personId }}
          className={`${LINK} self-start`}
        >
          {`Back to ${now.name || NO_NAME}`}
        </Link>
      ) : (
        <Link to="/trees/$treeId/history" params={{ treeId }} className={`${LINK} self-start`}>
          Recent changes
        </Link>
      )}
    </>
  )
}

/** One change: who, the whole change's summary, what changed in this person, and when. */
function Change({
  change,
  copy,
  lookup,
}: {
  change: RecordChange
  copy: HistoryCopy | undefined
  lookup: NameLookup
}) {
  const { tree, graph } = useTree()
  const { entry } = change
  const lines = copy ? copyLines(copy, lookup) : []
  return (
    <li className="flex flex-col gap-1 rounded-2xl border border-line bg-surface p-4">
      <p className="font-semibold text-ink">{actorWords(entry.by)}</p>
      <p className="text-ink">
        <Summary treeId={tree.treeId} parts={entrySummary(entry, graph)} />
      </p>
      {lines.length === 0 ? (
        <p className="text-quiet">Nothing shown here changed.</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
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
  )
}
