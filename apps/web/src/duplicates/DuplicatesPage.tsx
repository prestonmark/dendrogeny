import {
  hasAtLeastRole,
  type DuplicatesResponse,
  type MatchBand,
  type PersonMatch,
  type TreeGraph,
} from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { saveFailure } from '../people/failures.ts'
import { familyHints } from '../people/family-hints.ts'
import { lifeYears } from '../people/life-years.ts'
import { NO_NAME } from '../people/relative-words.ts'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK, PILL } from '../ui.tsx'
import { reasonWords } from './reasons.ts'

/** How many pairs show at first, and how many more each time. */
const PAGE_SIZE = 20

const BANDS: Record<MatchBand, string> = {
  sure: 'Almost certainly the same person',
  likely: 'Probably the same person',
  possible: 'Possibly the same person',
}

/**
 * The tree's possible duplicates (#201, ADR 0014), for owners and editors: people who may have
 * been entered twice, with why, to merge or to mark as not the same person.
 */
export function DuplicatesPage() {
  usePageTitle('Possible duplicates')
  const { tree } = useTree()
  return (
    <>
      <PageHeading>Possible duplicates</PageHeading>
      {hasAtLeastRole(tree.role, 'editor') ? (
        <Duplicates />
      ) : (
        <p className="text-quiet">Only editors and owners can merge people.</p>
      )}
    </>
  )
}

function Duplicates() {
  const { tree, graph } = useTree()
  const { treeId } = tree
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const queryKey = ['duplicates', treeId]
  const [shown, setShown] = useState(PAGE_SIZE)
  const [marked, setMarked] = useState<string>()
  const message = useRef<HTMLParagraphElement>(null)

  // Worked out afresh each time the page opens, but not each time the tab is looked at again:
  // it reads the whole tree.
  const duplicates = useQuery({
    queryKey,
    queryFn: () => api.fetchDuplicates(user.accessToken, treeId),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  })

  const nameOf = (personId: string) =>
    graph.people.find((person) => person.id === personId)?.name || NO_NAME

  const mark = useMutation({
    mutationFn: ({ a, b }: PersonMatch) => api.markDistinct(user.accessToken, treeId, [a, b]),
    onMutate: () => {
      setMarked(undefined)
    },
    onSuccess: (_, { a, b }) => {
      queryClient.setQueryData<DuplicatesResponse>(
        queryKey,
        (held) =>
          held && {
            ...held,
            pairs: held.pairs.filter((pair) => pair.a !== a || pair.b !== b),
            total: held.total - 1,
          },
      )
      setMarked(`${nameOf(a)} and ${nameOf(b)} won't be suggested again.`)
    },
  })

  // The button pressed has gone from the page, so its message takes the focus.
  useEffect(() => {
    if (marked !== undefined) message.current?.focus()
  }, [marked])

  // What an earlier visit found may name someone merged since.
  if (duplicates.isPending || (duplicates.isFetching && !duplicates.isFetchedAfterMount)) {
    return <Loading>Looking for duplicates…</Loading>
  }
  if (duplicates.isError) {
    return (
      <LoadError
        error={duplicates.error}
        what="the possible duplicates"
        onRetry={() => void duplicates.refetch()}
      />
    )
  }

  const inTree = new Set(graph.people.map(({ id }) => id))
  const pairs = duplicates.data.pairs.filter(({ a, b }) => inTree.has(a) && inTree.has(b))
  const { total } = duplicates.data
  const listed = duplicates.data.pairs.length

  return (
    <>
      {marked !== undefined && (
        <p ref={message} role="status" tabIndex={-1} className="text-ink focus:outline-none">
          {marked}
        </p>
      )}
      {pairs.length === 0 ? (
        <p className="text-ink">No one in this tree looks like they were entered twice.</p>
      ) : (
        <>
          <p className="text-quiet">
            These people look alike, and may have been entered twice. Merge the ones who are the
            same person. Mark the others, and they won&apos;t be suggested again.
          </p>
          <p className="text-quiet">
            {total === 1 ? '1 pair.' : `${total.toLocaleString('en-US')} pairs.`}
            {total > listed && ` Only the ${String(listed)} most likely are listed.`}
          </p>
          <ul aria-label="Possible duplicates" className="flex flex-col gap-4">
            {pairs.slice(0, shown).map((pair, index) => (
              <Pair
                // Pairs keep their order, and none is listed twice.
                key={`${pair.a} ${pair.b} ${String(index)}`}
                pair={pair}
                graph={graph}
                treeId={treeId}
                nameOf={nameOf}
                busy={mark.isPending}
                failure={
                  mark.isError && mark.variables === pair
                    ? saveFailure(mark.error, {
                        forbidden: 'You can no longer change this tree.',
                        otherwise: "We couldn't save that. Please try again.",
                      })
                    : undefined
                }
                onMark={() => {
                  mark.mutate(pair)
                }}
              />
            ))}
          </ul>
          {pairs.length > shown && (
            <div className="self-start">
              <Button
                variant="secondary"
                onClick={() => {
                  setShown(shown + PAGE_SIZE)
                }}
              >
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}

function Pair({
  pair,
  graph,
  treeId,
  nameOf,
  busy,
  failure,
  onMark,
}: {
  pair: PersonMatch
  graph: TreeGraph
  treeId: string
  nameOf: (personId: string) => string
  busy: boolean
  failure: string | undefined
  onMark: () => void
}) {
  const { a, b, band, reasons } = pair
  const { alike, unlike } = reasonWords(reasons)
  const both = `${nameOf(a)} and ${nameOf(b)}`
  return (
    <li data-pair={`${a} ${b}`} className={CARD}>
      <p className="font-semibold text-ink">{BANDS[band]}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {[a, b].map((personId) => (
          <Someone key={personId} graph={graph} treeId={treeId} personId={personId} />
        ))}
      </div>
      <div className="flex flex-col gap-1 text-sm text-quiet">
        {alike.length > 0 && <p>Alike: {alike.join(', ')}</p>}
        {unlike.length > 0 && <p>Unlike: {unlike.join(', ')}</p>}
      </div>
      {failure !== undefined && <Alert>{failure}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/trees/$treeId/people/$personId/merge"
          params={{ treeId, personId: a }}
          search={{ with: b }}
          aria-label={`Merge ${both}`}
          className={PILL}
        >
          Merge
        </Link>
        <button
          type="button"
          disabled={busy}
          onClick={onMark}
          aria-label={`Not the same person: ${both}`}
          className={PILL}
        >
          Not the same person
        </button>
      </div>
    </li>
  )
}

/** One of a pair: their name, life years and closest family, to tell the two apart. */
function Someone({
  graph,
  treeId,
  personId,
}: {
  graph: TreeGraph
  treeId: string
  personId: string
}) {
  const person = graph.people.find(({ id }) => id === personId)
  const years = person && lifeYears(person)
  return (
    <div className="flex min-w-0 flex-col">
      <Link
        to="/trees/$treeId/people/$personId"
        params={{ treeId, personId }}
        className={`self-start ${LINK}`}
      >
        {person?.name || 'No name recorded'}
      </Link>
      {years !== undefined && <span className="text-ink">{years}</span>}
      {familyHints(graph, personId).map((hint) => (
        <span key={hint} className="text-sm text-quiet">
          {hint}
        </span>
      ))}
    </div>
  )
}
