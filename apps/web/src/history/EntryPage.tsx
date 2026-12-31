import {
  hasAtLeastRole,
  type HistoryCopy,
  type HistoryEntryDetail,
  type RecordType,
  type TreeGraph,
} from '@dendrogeny/domain'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useId, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { listOf, NO_NAME } from '../people/relative-words.ts'
import { Loading } from '../brand/Loading.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK } from '../ui.tsx'
import { copyLines, type NameLookup } from './difference-words.ts'
import { copiedPersonName, useNameLookup } from './record-lookup.ts'
import { REMOVED, RemoveHistory } from './RemoveHistory.tsx'
import { UndoChange } from './UndoChange.tsx'
import { RECORD_NOUNS, actorWords, entrySummary, formatWhen, summaryText } from './words.ts'

const route = getRouteApi('/_app/trees/$treeId/history/$entryId')

/**
 * How long after a change its copies may still be on their way: the history function saves
 * them from the table's stream, usually within a second (ADR 0014).
 */
const SAVING_MS = 2 * 60 * 1000
/** How often to look again for copies still being saved. */
const SAVING_CHECK_MS = 2000

/** An edit so recent that copies not there yet may still come. */
function stillSaving(entry: HistoryEntryDetail | undefined, now = Date.now()): boolean {
  if (entry?.kind !== 'edit') return false
  if (now - new Date(entry.at).getTime() > SAVING_MS) return false
  return entry.copies.some((copy) => 'unavailable' in copy && copy.unavailable === 'not_kept')
}

/**
 * One change's page (#197): the summary, who and when, and for an edit what changed in each
 * record, field by field. A record since deleted shows by its name in the copy.
 */
export function EntryPage() {
  usePageTitle('Change')
  const { entryId } = route.useParams()
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const entry = useQuery({
    queryKey: ['history-entry', tree.treeId, entryId],
    queryFn: () => api.fetchHistoryEntry(user.accessToken, tree.treeId, entryId),
    refetchInterval: (query) => (stillSaving(query.state.data) ? SAVING_CHECK_MS : false),
  })

  if (entry.isPending) return <Loading>Loading the change…</Loading>
  if (entry.isError) {
    if (entry.error instanceof ApiError && entry.error.status === 404) {
      return (
        <>
          <PageHeading>Change not found</PageHeading>
          <p className="text-quiet">This change isn&apos;t in the tree&apos;s history.</p>
          <BackToChanges treeId={tree.treeId} />
        </>
      )
    }
    return (
      <>
        <PageHeading>Change</PageHeading>
        <LoadError error={entry.error} what="this change" onRetry={() => void entry.refetch()} />
      </>
    )
  }

  const detail = entry.data
  return (
    <>
      <div className="flex flex-col gap-1">
        {/* Plain text: each record's section below links to the person. */}
        <PageHeading>{summaryText(entrySummary(detail, graph))}</PageHeading>
        <p className="text-quiet">{`${actorWords(detail.by)} · ${formatWhen(detail.at)}`}</p>
        {detail.kind === 'edit' && detail.about && detail.about.kind !== 'merge' && (
          <Link
            to="/trees/$treeId/history/$entryId"
            params={{ treeId: tree.treeId, entryId: detail.about.entryId }}
            className={`${LINK} self-start`}
          >
            {detail.about.kind === 'undo'
              ? 'See the change it undid'
              : 'See the change the version came from'}
          </Link>
        )}
      </div>
      {detail.kind === 'edit' && (
        // Undoing opens another change's page, so its dialog must not carry over.
        <EditDetails
          key={detail.entryId}
          detail={detail}
          graph={graph}
          saving={stillSaving(detail)}
        />
      )}
      <BackToChanges treeId={tree.treeId} />
    </>
  )
}

function BackToChanges({ treeId }: { treeId: string }) {
  return (
    <Link to="/trees/$treeId/history" params={{ treeId }} className={`${LINK} self-start`}>
      Recent changes
    </Link>
  )
}

/** Each record the edit changed, with its differences. */
function EditDetails({
  detail,
  graph,
  saving,
}: {
  detail: Extract<HistoryEntryDetail, { kind: 'edit' }>
  graph: TreeGraph
  saving: boolean
}) {
  const { tree } = useTree()
  const lookup = useNameLookup(detail.copies, graph)
  const deleted = new Set(
    detail.records.filter((record) => record.action === 'delete').map((record) => record.id),
  )
  const nameOf = ({ type, id }: { type: RecordType; id: string }) => {
    const copy = detail.copies.find((candidate) => candidate.type === type && candidate.id === id)
    return copy ? recordTitle(copy, graph, lookup, false).text : GONE_RECORD[type]
  }
  return (
    <>
      {hasAtLeastRole(tree.role, 'editor') && !saving && (
        <UndoChange detail={detail} nameOf={nameOf} />
      )}
      {detail.copies.map((copy) => (
        <RecordChanges
          key={`${copy.type}-${copy.id}`}
          copy={copy}
          graph={graph}
          lookup={lookup}
          deleted={deleted.has(copy.id)}
          saving={saving}
        />
      ))}
    </>
  )
}

const GONE_RECORD: Record<RecordType, string> = {
  person: 'A person no longer in the tree',
  family: 'A family no longer in the tree',
  source: 'A source no longer in the tree',
  media: 'A photo or document no longer in the tree',
}

/** A record's heading: its name now, or as the copy had it, marked when deleted. */
function recordTitle(
  copy: HistoryCopy,
  graph: TreeGraph,
  lookup: NameLookup,
  deleted: boolean,
): { text: string; link?: 'person' | 'history' } {
  const mark = (text: string) => (deleted ? `${text} (deleted)` : text)
  const record = 'unavailable' in copy ? undefined : (copy.after ?? copy.before)
  switch (copy.type) {
    case 'person': {
      const now = graph.people.find((person) => person.id === copy.id)
      if (now && !deleted) return { text: now.name || NO_NAME, link: 'person' }
      if (record && 'names' in record) {
        return { text: mark(copiedPersonName(record.names)), link: 'history' }
      }
      return { text: GONE_RECORD.person }
    }
    case 'family': {
      const partners =
        record && 'partners' in record
          ? record.partners
          : graph.families.find((family) => family.id === copy.id)?.partners
      if (!partners) return { text: GONE_RECORD.family }
      if (partners.length === 0) return { text: mark('A family') }
      const names = partners.map((personId) => {
        const name = lookup.person(personId)
        return name === undefined ? 'someone no longer in the tree' : name || NO_NAME
      })
      return { text: mark(`Family of ${listOf(names)}`) }
    }
    case 'source': {
      const title = record && 'title' in record ? record.title : lookup.source(copy.id)
      return { text: title === undefined ? GONE_RECORD.source : mark(title) }
    }
    case 'media': {
      if (!record || !('fileId' in record)) return { text: GONE_RECORD.media }
      return { text: mark(record.title ?? 'A photo or document') }
    }
  }
}

function RecordChanges({
  copy,
  graph,
  lookup,
  deleted,
  saving,
}: {
  copy: HistoryCopy
  graph: TreeGraph
  lookup: NameLookup
  deleted: boolean
  saving: boolean
}) {
  const headingId = useId()
  const { tree } = useTree()
  const title = recordTitle(copy, graph, lookup, deleted)
  let body: ReactNode
  if ('unavailable' in copy) {
    body =
      copy.unavailable === 'too_large' ? (
        <p className="text-quiet">
          This change is too large to show here.
          {copy.type === 'person' && (
            <>
              {' '}
              It&apos;s in{' '}
              <Link
                to="/trees/$treeId/people/$personId/history"
                params={{ treeId: tree.treeId, personId: copy.id }}
                className={LINK}
              >
                their history
              </Link>
              .
            </>
          )}
        </p>
      ) : copy.unavailable === 'removed' ? (
        <p className="text-quiet">{REMOVED}</p>
      ) : saving ? (
        <Loading>Details are still being saved…</Loading>
      ) : (
        <p className="text-quiet">No details of this change were kept.</p>
      )
  } else {
    const lines = copyLines(copy, lookup)
    body =
      lines.length === 0 ? (
        <p className="text-quiet">Nothing shown here changed.</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )
  }
  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        {title.link === undefined ? (
          title.text
        ) : (
          <Link
            to={
              title.link === 'person'
                ? '/trees/$treeId/people/$personId'
                : '/trees/$treeId/people/$personId/history'
            }
            params={{ treeId: tree.treeId, personId: copy.id }}
            className={LINK}
          >
            {title.text}
          </Link>
        )}
      </h2>
      {body}
      {/* A person's is on their history page; families and sources have none (#211). */}
      {tree.role === 'owner' && copy.type !== 'person' && !('unavailable' in copy) && (
        <RemoveHistory
          type={copy.type}
          id={copy.id}
          name={`this ${RECORD_NOUNS[copy.type]}`}
          label={`Remove this history: ${title.text}`}
          inTree={
            copy.type === 'family'
              ? graph.families.some((family) => family.id === copy.id)
              : !deleted
          }
        />
      )}
    </section>
  )
}
