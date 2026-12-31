import type { ImportJob, ImportProposal, MatchBand, Person, TreeGraph } from '@dendrogeny/domain'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { CountTable } from '../manage/ImportReport.tsx'
import { lifeYears } from '../people/life-years.ts'
import { NO_NAME } from '../people/relative-words.ts'
import { LoadError } from '../shell/page.tsx'
import { useServices } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button } from '../ui.tsx'
import {
  acceptAll,
  clearAll,
  loadChoices,
  matchedPeople,
  saveChoices,
  stillProposed,
  takenBy,
  type Choices,
  type MatchedPerson,
} from './choices.ts'
import { MatchCard, type Details } from './MatchCard.tsx'

type ReviewJob = Extract<ImportJob, { state: 'review' }>

/** How many people a group shows at first, and how many more each time. */
const PAGE_SIZE = 20

const BANDS: readonly { band: MatchBand; title: string; hint: string }[] = [
  {
    band: 'sure',
    title: 'Almost certainly in the tree',
    hint: 'Check any whose facts differ, which come first, then accept the rest together.',
  },
  {
    band: 'likely',
    title: 'Probably in the tree',
    hint: 'They have a lot in common. Look through them before you accept them.',
  },
  {
    band: 'possible',
    title: 'Possibly in the tree',
    hint: 'They have something in common, but may well be different people. Answer each in turn.',
  },
]

/** "1 person", "2,086 people". */
function people(count: number): string {
  return count === 1 ? '1 person' : `${count.toLocaleString('en-US')} people`
}

/** What a file's comparison with the tree found, for the owner to go through and apply. */
export function ProposalReview({
  job,
  notice,
  refreshJob,
  ...rest
}: {
  job: ReviewJob
  /** Something to say first, once there's anything to show. */
  notice: ReactNode
  /** Reads the job again, for a proposal link that works. */
  refreshJob: () => Promise<unknown>
  /** Whether the tree has changed since, so it has to be compared again. */
  changed: boolean
  applying: boolean
  failure: string | undefined
  onApply: (choices: Choices) => void
}) {
  const { api } = useServices()
  const { tree } = useTree()
  const queryClient = useQueryClient()
  const proposal = useQuery({
    queryKey: ['import-proposal', job.id, job.treeVersion, job.matchedAt],
    queryFn: () => {
      // The latest link, as each works for a few minutes only.
      const latest = queryClient.getQueryData<ImportJob>(['import', tree.treeId, job.id])
      const { url } = latest?.state === 'review' ? latest.proposal : job.proposal
      return api.fetchProposal(url)
    },
    staleTime: Infinity,
  })

  if (proposal.isPending) return <Loading>Loading what was found…</Loading>
  if (proposal.isError) {
    return (
      <>
        {notice}
        <LoadError
          error={proposal.error}
          what="what was found"
          onRetry={() => void refreshJob().then(() => proposal.refetch())}
        />
      </>
    )
  }
  return (
    <>
      {notice}
      <Decide job={job} proposal={proposal.data} {...rest} />
    </>
  )
}

function Decide({
  job,
  proposal,
  changed,
  applying,
  failure,
  onApply,
}: {
  job: ReviewJob
  proposal: ImportProposal
  changed: boolean
  applying: boolean
  failure: string | undefined
  onApply: (choices: Choices) => void
}) {
  const { graph } = useTree()
  const [choices, setChoices] = useState<Choices>(() =>
    stillProposed(loadChoices(job.id), proposal.matches),
  )
  const decide = (next: Choices) => {
    setChoices(next)
    saveChoices(job.id, next)
  }

  const groups = useMemo(() => matchedPeople(proposal.matches), [proposal])
  const fileGraph = useMemo<TreeGraph>(() => ({ treeVersion: 0, ...proposal.file }), [proposal])
  const details = useMemo<Details>(() => {
    const byId = (people: readonly Person[]) => new Map(people.map((one) => [one.id, one]))
    return { file: byId(proposal.details.file), tree: byId(proposal.details.tree) }
  }, [proposal])
  const names = useMemo(
    () => new Map(proposal.file.people.map(({ id, name }) => [id, name || NO_NAME])),
    [proposal],
  )
  const newPeople = useMemo(() => {
    const matched = new Set(proposal.matches.map(({ file }) => file))
    return proposal.file.people.filter(({ id }) => !matched.has(id))
  }, [proposal])
  const taken = useMemo(() => takenBy(choices), [choices])

  const { counts } = proposal
  const total = proposal.file.people.length
  const all = [...groups.sure, ...groups.likely, ...groups.possible]
  const unanswered = all.filter(({ file }) => choices[file] === undefined).length
  const keptUntil = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(
    new Date(job.expiresAt),
  )

  return (
    <>
      <p className="text-ink">
        Go through who the file and the tree both have, and say who is the same person. Nothing in
        the tree changes until you choose Apply. The file is kept until {keptUntil}, and your
        answers stay in this browser.
      </p>
      <CountTable
        caption={`${people(total)} in the file`}
        rows={[
          ['Almost certainly in the tree', counts.people.sure],
          ['Probably in the tree', counts.people.likely],
          ['Possibly in the tree', counts.people.possible],
          ['New', counts.people.new],
          ['With facts that differ', counts.differing],
        ]}
      />
      {BANDS.map(({ band, title, hint }) => {
        const group = groups[band]
        return (
          group.length > 0 && (
            <Group key={band} title={title} hint={hint}>
              {band !== 'possible' && (
                <AllAtOnce people={group} choices={choices} onDecide={decide} />
              )}
              <Paged
                items={group}
                render={(person) => (
                  <MatchCard
                    key={person.file}
                    person={person}
                    fileGraph={fileGraph}
                    graph={graph}
                    details={details}
                    choice={choices[person.file]}
                    takenFrom={(id) => {
                      const other = taken.get(id)
                      return other === undefined || other === person.file
                        ? undefined
                        : names.get(other)
                    }}
                    onChoose={(choice) => {
                      decide({ ...choices, [person.file]: choice })
                    }}
                  />
                )}
              />
            </Group>
          )
        )
      })}
      {newPeople.length > 0 && (
        <Group title="New people" hint="No one in the tree is like them, so they'll be added.">
          <Paged
            items={newPeople}
            render={(person) => {
              const years = lifeYears(person)
              return (
                <li key={person.id} className="text-ink">
                  {person.name || NO_NAME}
                  {years !== undefined && <span className="text-quiet">, {years}</span>}
                </li>
              )
            }}
          />
        </Group>
      )}
      <Group title="Apply">
        <p className="text-ink">
          {taken.size === 0 ? 'No one will be merged.' : `${people(taken.size)} will be merged.`}{' '}
          {total === taken.size
            ? 'No one will be added as new.'
            : `${people(total - taken.size)} will be added as new.`}
        </p>
        {unanswered > 0 && (
          <p className="text-ink">
            {unanswered === 1
              ? "1 of them has a match you haven't answered. They'll be added as new."
              : `${unanswered.toLocaleString('en-US')} of them have a match you haven't answered. They'll be added as new.`}
          </p>
        )}
        <p className="text-quiet">
          Where facts differ, the tree&apos;s stay, and the report lists them. A merged file
          can&apos;t be undone in one go.
        </p>
        {failure !== undefined && <Alert>{failure}</Alert>}
        <Button
          disabled={changed || applying}
          onClick={() => {
            onApply(choices)
          }}
        >
          {applying ? 'Applying…' : 'Apply'}
        </Button>
      </Group>
    </>
  )
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      {hint !== undefined && <p className="text-quiet">{hint}</p>}
      {children}
    </section>
  )
}

/** Accepts a whole group's best matches, or takes its answers back. */
function AllAtOnce({
  people: group,
  choices,
  onDecide,
}: {
  people: readonly MatchedPerson[]
  choices: Choices
  onDecide: (choices: Choices) => void
}) {
  const [said, setSaid] = useState<string>()
  const message = useRef<HTMLParagraphElement>(null)
  // The button pressed may have gone, so what it did takes the focus.
  useEffect(() => {
    if (said !== undefined) message.current?.focus()
  }, [said])

  const accepted = acceptAll(group, choices)
  const adds = Object.keys(accepted).length - Object.keys(choices).length
  const answered = group.filter(({ file }) => choices[file] !== undefined).length
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        {adds > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              onDecide(accepted)
              setSaid(
                `${adds === 1 ? '1 match' : `${adds.toLocaleString('en-US')} matches`} accepted.`,
              )
            }}
          >
            Accept all of these
          </Button>
        )}
        {answered > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              onDecide(clearAll(group, choices))
              setSaid('Answers cleared.')
            }}
          >
            Clear these answers
          </Button>
        )}
      </div>
      {said !== undefined && (
        <p ref={message} role="status" tabIndex={-1} className="text-quiet focus:outline-none">
          {said}
        </p>
      )}
    </div>
  )
}

/** A long list, a few at a time. */
function Paged<T>({ items, render }: { items: readonly T[]; render: (item: T) => ReactNode }) {
  const [shown, setShown] = useState(PAGE_SIZE)
  return (
    <>
      <ul className="flex flex-col gap-4">{items.slice(0, shown).map(render)}</ul>
      {items.length > shown && (
        <>
          <p className="text-sm text-quiet">
            {`${shown.toLocaleString('en-US')} of ${items.length.toLocaleString('en-US')} shown.`}
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              setShown(shown + PAGE_SIZE)
            }}
          >
            Show more
          </Button>
        </>
      )}
    </>
  )
}
