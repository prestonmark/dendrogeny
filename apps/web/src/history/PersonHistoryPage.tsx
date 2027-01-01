import {
  hasAtLeastRole,
  type HistoryCopy,
  type HistoryRecord,
  type LeftOut,
  type Person,
  type RecordChange,
  type RecordHistoryPage,
  type RestoreFrom,
} from '@dendrogeny/domain'
import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useState } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { NO_NAME } from '../people/relative-words.ts'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Button, CARD, LINK, Status } from '../ui.tsx'
import { ChangePhotos, mediaLinkedIn } from './ChangePhotos.tsx'
import { copyLines, type NameLookup } from './difference-words.ts'
import { leftOutWords } from './put-back.ts'
import { copiedPersonName, useNameLookup } from './record-lookup.ts'
import { REMOVED, RemoveHistory } from './RemoveHistory.tsx'
import { RestoreDialog, type PersonVersion } from './RestoreVersion.tsx'
import { Summary } from './Summary.tsx'
import { actorWords, entrySummary, formatWhen, GONE, memberWords } from './words.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/history')

/**
 * How long to wait for a change still being saved: the history function saves copies from the
 * table's stream, usually within a second (ADR 0014).
 */
const SAVING_MS = 2 * 60 * 1000
/** How often to look again while waiting. */
const SAVING_CHECK_MS = 2000

/** The person as a change left them, or as they were when it deleted them. */
function versionIn(change: RecordChange | undefined): Person | undefined {
  // A person's history holds only people.
  return (change?.after ?? change?.before) as Person | undefined
}

/**
 * What a change did to the person, as its entry has it: the version it wrote, or deleted. It's
 * known even once an owner has removed the change's copies (#211). A merged import's entry
 * doesn't list its records (#202), so theirs is known only from the copies, and an import
 * never deletes anyone.
 */
function recordIn(
  change: RecordChange | undefined,
  personId: string,
): Pick<HistoryRecord, 'action' | 'version'> | undefined {
  if (change?.entry.kind === 'edit') {
    return change.entry.records.find(({ type, id }) => type === 'person' && id === personId)
  }
  return change?.after && { action: 'update', version: change.after.version }
}

/** Whether the person's current version is newer than the latest change listed. */
function isBehind(
  data: InfiniteData<RecordHistoryPage> | undefined,
  personId: string,
  version: number | undefined,
): boolean {
  if (data === undefined || version === undefined) return false
  const latest = data.pages[0]?.changes[0]
  // With its copies removed, there's no telling which version an import wrote.
  if (latest?.removed && latest.entry.kind === 'import') return false
  return version > (recordIn(latest, personId)?.version ?? 1)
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
  const originalId = useId()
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
      !gaveUp && isBehind(query.state.data, personId, version) ? SAVING_CHECK_MS : false,
  })
  const changes = useMemo(
    () => history.data?.pages.flatMap((page) => page.changes) ?? [],
    [history.data],
  )
  const latest = history.data?.pages[0]?.changes[0]
  const behind = isBehind(history.data, personId, version)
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
  const entryMedia = useMemo(
    () => changes.flatMap(({ entry }) => (entry.kind === 'edit' ? (entry.media ?? []) : [])),
    [changes],
  )
  const lookup = useNameLookup(copies, graph, entryMedia)

  const [restoring, setRestoring] = useState<PersonVersion>()
  const [done, setDone] = useState<{ restored: LeftOut } | 'removed'>()
  const canEdit = hasAtLeastRole(tree.role, 'editor')
  let from: RestoreFrom | undefined
  if (now) {
    if (version !== undefined) from = { version }
  } else if (latest) {
    const last = recordIn(latest, personId)
    if (last) from = { deletedVersion: last.version }
  }
  const offerRestore =
    canEdit && from
      ? (restorable: PersonVersion) => {
          setDone(undefined)
          setRestoring(restorable)
        }
      : undefined
  // How they were before the first change kept: for someone imported, as the file had them.
  const oldest = history.hasNextPage ? undefined : changes.at(-1)
  const original = oldest?.after ? (oldest.before as Person | undefined) : undefined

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

  // Someone deleted, by their latest copy; no one once an owner has removed them all.
  const copied = changes.map(versionIn).find((copy) => copy !== undefined)
  let name: string | undefined
  if (now) {
    name = now.name || NO_NAME
  } else if (latest) {
    name = copied ? `${copiedPersonName(copied.names)} (deleted)` : GONE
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
          {done !== undefined && done !== 'removed' && (
            <Status>
              {['The earlier version is now the current one.', ...leftOutWords(done.restored)].join(
                ' ',
              )}
            </Status>
          )}
          {done === 'removed' && <Status>The history has been removed.</Status>}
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
                  currentVersion={version}
                  onRestore={offerRestore}
                />
              ))}
            </ul>
          )}
          {oldest && original && offerRestore && (
            <section aria-labelledby={originalId} className={CARD}>
              <h2 id={originalId} className="font-semibold text-ink">
                Before these changes
              </h2>
              <p className="text-ink">How they were before the first change listed here.</p>
              <div className="self-start">
                <Button
                  variant="secondary"
                  onClick={() => {
                    offerRestore({ entryId: oldest.entry.entryId, copy: original })
                  }}
                >
                  Restore this version
                </Button>
              </div>
            </section>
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
      {/* Copies are removed all at once, so while the latest is there, there's some to remove. */}
      {tree.role === 'owner' && latest && !latest.removed && (
        <RemoveHistory
          type="person"
          id={personId}
          name={now ? now.name || NO_NAME : copiedPersonName(copied?.names)}
          inTree={now !== undefined}
          onRemoved={() => {
            setDone('removed')
          }}
        />
      )}
      {restoring && (
        <RestoreDialog
          version={restoring}
          name={now ? now.name || NO_NAME : copiedPersonName(copied?.names)}
          from={from}
          deletedBy={
            latest?.before && recordIn(latest, personId)?.action === 'delete'
              ? latest.entry.entryId
              : undefined
          }
          onRestored={(leftOut) => {
            setRestoring(undefined)
            setDone({ restored: leftOut })
            setGaveUp(false)
          }}
          onClose={() => {
            setRestoring(undefined)
          }}
        />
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
  currentVersion,
  onRestore,
}: {
  change: RecordChange
  copy: HistoryCopy | undefined
  lookup: NameLookup
  /** The person's version now, or undefined for someone deleted. */
  currentVersion: number | undefined
  /** Asks to restore a version; undefined for anyone who can't. */
  onRestore: ((version: PersonVersion) => void) | undefined
}) {
  const { tree, graph } = useTree()
  const { entry } = change
  const version = versionIn(change)
  const isCurrent = change.after !== undefined && change.after.version === currentVersion
  const lines = copy ? copyLines(copy, lookup) : []
  return (
    <li className="flex flex-col gap-1 rounded-2xl border border-line bg-surface p-4">
      <p className="font-semibold text-ink">{actorWords(entry.by)}</p>
      <p className="text-ink">
        <Summary treeId={tree.treeId} parts={entrySummary(entry, graph)} />
      </p>
      {change.removed ? (
        <p className="text-quiet">{REMOVED}</p>
      ) : lines.length === 0 ? (
        <p className="text-quiet">Nothing shown here changed.</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      {copy && entry.kind === 'edit' && <ChangePhotos media={mediaLinkedIn(copy, entry.media)} />}
      <p className="text-sm">
        <Link
          to="/trees/$treeId/history/$entryId"
          params={{ treeId: tree.treeId, entryId: entry.entryId }}
          className={LINK}
        >
          <time dateTime={entry.at}>{formatWhen(entry.at)}</time>
        </Link>
      </p>
      {onRestore && version && !isCurrent && (
        <div className="mt-2 self-start">
          <Button
            variant="secondary"
            aria-label={`Restore this version, from ${formatWhen(entry.at)}`}
            onClick={() => {
              onRestore({ entryId: entry.entryId, copy: version })
            }}
          >
            Restore this version
          </Button>
        </div>
      )}
    </li>
  )
}
