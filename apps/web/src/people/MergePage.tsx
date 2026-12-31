import {
  hasAtLeastRole,
  mergeConflicts,
  mergeProblem,
  mergeRequest,
  type ChangesRequest,
  type Family,
  type MergeFact,
  type MergeProblem,
  type Person,
  type TreeGraph,
  type TreeGraphPerson,
} from '@dendrogeny/domain'
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { PersonField } from '../search/PersonField.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, LINK } from '../ui.tsx'
import { isConflict, saveFailure } from './failures.ts'
import { familyHints } from './family-hints.ts'
import { lifeYears } from './life-years.ts'
import { storeLink } from './links.ts'
import { compareRecords, conflictWords } from './merge-comparison.ts'
import { NO_NAME } from './relative-words.ts'

const route = getRouteApi('/_app/trees/$treeId/people/$personId/merge')

const CHANGED =
  'Someone else changed one of them or their families just now. Check them again below, then merge.'
const TOO_MANY = "They're in too many families to merge at once."

const ORDINALS = ['First record', 'Second record'] as const

/** Why the two can't be merged, or undefined when they can. */
function problemWords(problem: MergeProblem | undefined, name: string): string | undefined {
  switch (problem) {
    case 'same_person':
      return `Choose someone other than ${name}.`
    case 'partners':
      return "They're partners, so they can't be one person."
    case 'ancestor':
      return "One is the other's ancestor, so they can't be one person."
    case undefined:
      return undefined
  }
}

function mergeFailure(error: unknown): string {
  if (isConflict(error)) return CHANGED
  if (error instanceof ApiError && error.status === 413) {
    return error.code === 'record_too_large'
      ? 'Together they have more notes and details than one person can hold.'
      : TOO_MANY
  }
  return saveFailure(error, {
    forbidden: 'You can no longer change this tree.',
    otherwise: "We couldn't merge them. Please try again.",
  })
}

/**
 * Merging two records of one person (#201, ADR 0014), for editors and owners: choosing the
 * other record, comparing the two, then which to keep and which of the facts that differ. The
 * merge is one change, which its page in the history can undo.
 */
export function MergePage() {
  const { personId } = route.useParams()
  const { with: otherId } = route.useSearch()
  const context = useTree()
  const { tree } = context
  const { treeId } = tree
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  /**
   * The tree as it was when Merge was pressed. Once merged, one of the two is gone from the
   * new one, and the page would say so just before it leaves.
   */
  const [held, setHeld] = useState<TreeGraph>()
  const graph = held ?? context.graph

  const merge = useMutation({
    mutationFn: async ({ changes, about }: ChangesRequest) => {
      const saved = await api.saveChanges(user.accessToken, treeId, changes, about)
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      return saved
    },
    onMutate: () => {
      setHeld(context.graph)
    },
    onSuccess: async ({ entryId }, { about }) => {
      if (about?.kind !== 'merge') return
      const { kept, merged } = about
      // The API moved these with them.
      for (const link of ['homePersonId', 'personId'] as const) {
        if (tree[link] === merged) storeLink(queryClient, treeId, link, kept)
      }
      await navigate({
        to: '/trees/$treeId/people/$personId',
        params: { treeId, personId: kept },
        state: { merged: { personId: kept, ...(entryId !== undefined && { entryId }) } },
        // Going back leads to where they came from, not to merging someone who has gone.
        replace: true,
      })
    },
    onError: async (error) => {
      setHeld(undefined)
      if (!isConflict(error)) return
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
      await Promise.all(
        ['person', 'family'].map((type) =>
          queryClient.refetchQueries({ queryKey: [type, treeId], type: 'active' }),
        ),
      )
    },
  })

  const person = graph.people.find(({ id }) => id === personId)
  const other = graph.people.find(({ id }) => id === otherId)
  usePageTitle(person ? 'Merge two people' : 'Person not found')

  if (!person) {
    return (
      <>
        <PageHeading>Person not found</PageHeading>
        <p className="text-quiet">No one in this tree has this address.</p>
        <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
          Back to the tree
        </Link>
      </>
    )
  }

  const name = person.name || NO_NAME
  const theirPage = (label: string) => (
    <Link
      to="/trees/$treeId/people/$personId"
      params={{ treeId, personId }}
      className={`self-start ${LINK}`}
    >
      {label}
    </Link>
  )
  if (!hasAtLeastRole(tree.role, 'editor')) {
    return (
      <>
        <PageHeading>Merge two people</PageHeading>
        <p className="text-quiet">Only editors and owners can merge people.</p>
        {theirPage('Back to their page')}
      </>
    )
  }

  const problem = other && problemWords(mergeProblem(graph, personId, other.id), name)
  return (
    <>
      <PageHeading>Merge two people</PageHeading>
      <p className="text-quiet">
        When someone was entered twice, merging makes the two records one, with the names, events,
        facts, notes, sources and family links of both. You can undo it afterwards.
      </p>
      <PersonField
        key={otherId ?? ''}
        graph={graph}
        label={`The other record of ${name}`}
        personId={other?.id}
        onPick={(picked) => {
          merge.reset()
          void navigate({
            to: '/trees/$treeId/people/$personId/merge',
            params: { treeId, personId },
            search: { with: picked },
            replace: true,
          })
        }}
      />
      {otherId !== undefined && !other && (
        <p className="text-ink">The other record is no longer in this tree.</p>
      )}
      {problem !== undefined && <p className="text-ink">{problem}</p>}
      {other && problem === undefined ? (
        <TwoRecords
          key={`${personId} ${other.id}`}
          graph={graph}
          people={[person, other]}
          merging={merge.isPending || merge.isSuccess}
          failure={merge.isError ? merge.error : undefined}
          onMerge={merge.mutate}
          cancel={theirPage('Cancel')}
        />
      ) : (
        theirPage('Cancel')
      )}
    </>
  )
}

/** Both people's records and every family either is in, under the tree's version. */
function useTwoRecords(graph: TreeGraph, ids: readonly [string, string]) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree } = useTree()
  const { treeId } = tree
  const [first, second] = ids
  const familyIds = useMemo(
    () =>
      graph.families
        .filter(({ partners, children }) =>
          [first, second].some(
            (id) => partners.includes(id) || children.some(({ personId }) => personId === id),
          ),
        )
        .map(({ id }) => id),
    [graph, first, second],
  )
  const people = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['person', treeId, id, graph.treeVersion],
      queryFn: () => api.fetchPerson(user.accessToken, treeId, id),
    })),
  })
  const families = useQueries({
    queries: familyIds.map((id) => ({
      queryKey: ['family', treeId, id, graph.treeVersion],
      queryFn: () => api.fetchFamily(user.accessToken, treeId, id),
    })),
  })
  const [one, two] = people.map(({ data }) => data)
  const loaded = families.flatMap(({ data }) => (data ? [data] : []))
  const failed = [...people, ...families].filter(({ isError }) => isError)
  return {
    records:
      one && two && loaded.length === familyIds.length
        ? { people: [one, two] as const, families: loaded }
        : undefined,
    error: failed[0]?.error,
    retry: () => {
      for (const query of failed) void query.refetch()
    },
  }
}

function TwoRecords({
  graph,
  people,
  merging,
  failure,
  onMerge,
  cancel,
}: {
  graph: TreeGraph
  people: readonly [TreeGraphPerson, TreeGraphPerson]
  merging: boolean
  failure: Error | undefined
  onMerge: (request: ChangesRequest) => void
  cancel: ReactNode
}) {
  const [first, second] = people
  const { records, error, retry } = useTwoRecords(graph, [first.id, second.id])
  const [keptId, setKeptId] = useState(first.id)
  /** Whose each fact is, where the editor has said. It stays theirs whoever is kept. */
  const [chosen, setChosen] = useState<Partial<Record<MergeFact, string>>>({})
  const alert = useRef<HTMLDivElement>(null)

  // It's above what was pressed, and says to look again at what's below it.
  useEffect(() => {
    if (failure) alert.current?.focus()
  }, [failure])

  return (
    <>
      {failure && (
        <div ref={alert} tabIndex={-1} className="focus:outline-none">
          <Alert>{mergeFailure(failure)}</Alert>
        </div>
      )}
      {records ? (
        <MergeForm
          graph={graph}
          people={people}
          records={records.people}
          families={records.families}
          keptId={keptId}
          onKeep={setKeptId}
          chosen={chosen}
          onChoose={(fact, whose) => {
            setChosen({ ...chosen, [fact]: whose })
          }}
          merging={merging}
          onMerge={onMerge}
        />
      ) : error ? (
        <LoadError error={error} what="their details" onRetry={retry} />
      ) : (
        <Loading>Loading details…</Loading>
      )}
      {cancel}
    </>
  )
}

function MergeForm({
  graph,
  people,
  records,
  families,
  keptId,
  onKeep,
  chosen,
  onChoose,
  merging,
  onMerge,
}: {
  graph: TreeGraph
  people: readonly [TreeGraphPerson, TreeGraphPerson]
  records: readonly [Person, Person]
  families: readonly Family[]
  keptId: string
  onKeep: (personId: string) => void
  chosen: Partial<Record<MergeFact, string>>
  onChoose: (fact: MergeFact, personId: string) => void
  merging: boolean
  onMerge: (request: ChangesRequest) => void
}) {
  const [first, second] = records
  // In the order of the columns, whoever is kept.
  const conflicts = mergeConflicts(first, second)
  const [kept, merged] = keptId === first.id ? [first, second] : [second, first]
  const request = mergeRequest({
    kept,
    merged,
    families,
    choices: Object.fromEntries(
      conflicts.map(({ fact }) => [fact, (chosen[fact] ?? keptId) === keptId ? 'kept' : 'merged']),
    ),
  })

  return (
    <>
      <Comparison graph={graph} people={people} records={records} />
      <Choice
        title="Which one to keep"
        hint="The one you keep stays where it is, with its main name. Links to the other move to it."
        options={people.map((person, index) => ({
          value: person.id,
          label: [`${ORDINALS[index] ?? ''}: ${person.name || NO_NAME}`, lifeYears(person)]
            .filter((part) => part !== undefined)
            .join(', '),
        }))}
        value={keptId}
        onChange={onKeep}
      />
      {conflicts.length > 0 && (
        <p className="text-ink">
          They differ on what follows, and only one can be right. The other is dropped, but the
          history keeps it.
        </p>
      )}
      {conflicts.map((conflict) => {
        const { title, options } = conflictWords(conflict)
        return (
          <Choice
            key={conflict.fact}
            title={title}
            options={options.map((label, index) => ({
              value: records[index]?.id ?? '',
              label,
            }))}
            value={chosen[conflict.fact] ?? keptId}
            onChange={(personId) => {
              onChoose(conflict.fact, personId)
            }}
          />
        )
      })}
      {request.ok ? (
        <Button
          disabled={merging}
          onClick={() => {
            onMerge(request.request)
          }}
        >
          {merging ? 'Merging…' : 'Merge'}
        </Button>
      ) : (
        <Alert>{request.reason === 'too_many' ? TOO_MANY : CHANGED}</Alert>
      )}
    </>
  )
}

/** A question with a radio button for each answer. */
function Choice({
  title,
  hint,
  options,
  value,
  onChange,
}: {
  title: string
  hint?: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <fieldset className={CARD} {...(hint !== undefined && { 'aria-describedby': `${id}-hint` })}>
      {/* Floated, so the legend sits inside the card's border rather than on it. */}
      <legend className="float-left w-full text-lg font-semibold text-ink">{title}</legend>
      {hint !== undefined && (
        <p id={`${id}-hint`} className="text-quiet">
          {hint}
        </p>
      )}
      <div className="flex flex-col gap-1">
        {options.map((option) => {
          const choose = () => {
            onChange(option.value)
          }
          return (
            <label key={option.value} className="flex min-h-11 items-center gap-3 text-ink">
              <input
                type="radio"
                name={id}
                checked={option.value === value}
                onChange={choose}
                // Pressing the one already chosen says it's right, whoever is kept.
                onClick={choose}
                className="size-5 shrink-0 accent-accent"
              />
              {option.label}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** The two records side by side. */
function Comparison({
  graph,
  people,
  records: [first, second],
}: {
  graph: TreeGraph
  people: readonly [TreeGraphPerson, TreeGraphPerson]
  records: readonly [Person, Person]
}) {
  const { tree } = useTree()
  const rows = useMemo(() => compareRecords(first, second, graph), [first, second, graph])
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left text-ink">
        <thead>
          <tr className="align-top">
            <th scope="col" aria-label="Detail" className="w-20 p-3 sm:w-28" />
            {people.map((person, index) => {
              const years = lifeYears(person)
              return (
                <th key={person.id} scope="col" className="p-3 font-normal wrap-break-word">
                  <span className="block text-sm text-quiet">{ORDINALS[index]}</span>
                  <Link
                    to="/trees/$treeId/people/$personId"
                    params={{ treeId: tree.treeId, personId: person.id }}
                    className={LINK}
                  >
                    {person.name || 'No name recorded'}
                  </Link>
                  {years !== undefined && <span className="block text-sm">{years}</span>}
                  {familyHints(graph, person.id).map((hint) => (
                    <span key={hint} className="block text-sm text-quiet">
                      {hint}
                    </span>
                  ))}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ title, cells }) => (
            <tr key={title} className="border-t border-line align-baseline">
              <th scope="row" className="p-3 text-sm font-semibold wrap-break-word">
                {title}
              </th>
              {cells.map((items, column) => (
                <td key={column} className="p-3 wrap-break-word">
                  {items.length === 0 ? (
                    <span className="text-quiet">None</span>
                  ) : items.length === 1 ? (
                    items[0]
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {items.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
