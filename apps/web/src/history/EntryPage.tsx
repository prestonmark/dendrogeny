import {
  familyDifferences,
  personDifferences,
  sourceDifferences,
  type Family,
  type HistoryCopy,
  type HistoryEntryDetail,
  type Person,
  type RecordType,
  type Source,
  type TreeGraph,
} from '@dendrogeny/domain'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useId, useMemo, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { fullName } from '../people/person-details.ts'
import { listOf, NO_NAME } from '../people/relative-words.ts'
import { Loading } from '../brand/Loading.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK } from '../ui.tsx'
import {
  familyDifferenceLines,
  personDifferenceLines,
  sourceDifferenceLines,
  type NameLookup,
} from './difference-words.ts'
import { actorWords, entrySummary, formatWhen, summaryText } from './words.ts'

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
      </div>
      {detail.kind === 'edit' && (
        <EditDetails detail={detail} graph={graph} saving={stillSaving(detail)} />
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

/** A person's name as a copy has it. */
function copiedPersonName(names: readonly { given?: string; surname?: string }[] | undefined) {
  const first = names?.[0]
  return first ? fullName(first) || NO_NAME : NO_NAME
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
  const lookup = useLookup(detail, graph)
  const deleted = new Set(
    detail.records.filter((record) => record.action === 'delete').map((record) => record.id),
  )
  return (
    <>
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

/**
 * Names of people and titles of sources: people from the tree now, or from the entry's own
 * copies when they've gone; sources from the copies, or read from the tree.
 */
function useLookup(
  detail: Extract<HistoryEntryDetail, { kind: 'edit' }>,
  graph: TreeGraph,
): NameLookup {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const copied = useMemo(() => {
    const people = new Map<string, string>()
    const sources = new Map<string, string>()
    for (const copy of detail.copies) {
      if ('unavailable' in copy) continue
      const record = copy.after ?? copy.before
      if (copy.type === 'person' && record && 'names' in record) {
        people.set(copy.id, copiedPersonName(record.names))
      }
      if (copy.type === 'source' && record && 'title' in record) sources.set(copy.id, record.title)
    }
    return { people, sources }
  }, [detail])
  const cited = useMemo(() => {
    const ids = new Set<string>()
    for (const copy of detail.copies) {
      if ('unavailable' in copy) continue
      for (const record of [copy.before, copy.after]) {
        if (record) for (const sourceId of citedSources(record)) ids.add(sourceId)
      }
    }
    return [...ids].filter((sourceId) => !copied.sources.has(sourceId))
  }, [detail, copied])
  const sources = useQueries({
    queries: cited.map((sourceId) => ({
      queryKey: ['source', tree.treeId, sourceId, graph.treeVersion],
      queryFn: () => api.fetchSource(user.accessToken, tree.treeId, sourceId),
    })),
  })
  const titles = new Map(
    cited.flatMap((sourceId, index) => {
      const title = sources[index]?.data?.title
      return title === undefined ? [] : [[sourceId, title] as const]
    }),
  )
  const names = new Map(graph.people.map((person) => [person.id, person.name]))
  return {
    person: (personId) => names.get(personId) ?? copied.people.get(personId),
    source: (sourceId) => copied.sources.get(sourceId) ?? titles.get(sourceId),
  }
}

/** Every source a record cites, on itself or on its names and events. */
function citedSources(record: object): string[] {
  const found: string[] = []
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit)
    } else if (typeof value === 'object' && value !== null) {
      const fields = value as Record<string, unknown>
      if (Array.isArray(fields.citations)) {
        for (const citation of fields.citations as { sourceId?: unknown }[]) {
          if (typeof citation.sourceId === 'string') found.push(citation.sourceId)
        }
      }
      for (const key of ['names', 'events', 'attributes']) visit(fields[key])
    }
  }
  visit(record)
  return found
}

const GONE_RECORD: Record<RecordType, string> = {
  person: 'A person no longer in the tree',
  family: 'A family no longer in the tree',
  source: 'A source no longer in the tree',
}

/** A record's heading: its name now, or as the copy had it, marked when deleted. */
function recordTitle(
  copy: HistoryCopy,
  graph: TreeGraph,
  lookup: NameLookup,
  deleted: boolean,
): { text: string; personLink?: string } {
  const mark = (text: string) => (deleted ? `${text} (deleted)` : text)
  const record = 'unavailable' in copy ? undefined : (copy.after ?? copy.before)
  switch (copy.type) {
    case 'person': {
      const now = graph.people.find((person) => person.id === copy.id)
      if (now && !deleted) return { text: now.name || NO_NAME, personLink: copy.id }
      if (record && 'names' in record) return { text: mark(copiedPersonName(record.names)) }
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
  }
}

/** The lines for one record's copies. */
function linesOf(copy: HistoryCopy, lookup: NameLookup): string[] {
  if ('unavailable' in copy) return []
  // The schema pairs each type with its record; TypeScript can't narrow the union by it.
  switch (copy.type) {
    case 'person':
      return personDifferenceLines(
        personDifferences(copy.before as Person | undefined, copy.after as Person | undefined),
        lookup,
      )
    case 'family':
      return familyDifferenceLines(
        familyDifferences(copy.before as Family | undefined, copy.after as Family | undefined),
        lookup,
      )
    case 'source':
      return sourceDifferenceLines(
        sourceDifferences(copy.before as Source | undefined, copy.after as Source | undefined),
      )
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
        <p className="text-quiet">This change is too large to show here.</p>
      ) : saving ? (
        <Loading>Details are still being saved…</Loading>
      ) : (
        <p className="text-quiet">No details of this change were kept.</p>
      )
  } else {
    const lines = linesOf(copy, lookup)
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
        {title.personLink === undefined ? (
          title.text
        ) : (
          <Link
            to="/trees/$treeId/people/$personId"
            params={{ treeId: tree.treeId, personId: title.personLink }}
            className={LINK}
          >
            {title.text}
          </Link>
        )}
      </h2>
      {body}
    </section>
  )
}
