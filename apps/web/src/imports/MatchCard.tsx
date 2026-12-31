import {
  mergeConflicts,
  type ImportProposal,
  type Person,
  type TreeGraph,
} from '@dendrogeny/domain'
import { Link } from '@tanstack/react-router'
import { useId, useMemo, useState } from 'react'
import { reasonWords } from '../duplicates/reasons.ts'
import { ComparisonTable } from '../people/ComparisonTable.tsx'
import { familyHints } from '../people/family-hints.ts'
import { lifeYears } from '../people/life-years.ts'
import { compareRecords, conflictWords } from '../people/merge-comparison.ts'
import { NO_NAME } from '../people/relative-words.ts'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK, PILL } from '../ui.tsx'
import type { MatchedPerson } from './choices.ts'

/**
 * Both sides in full, by ID. They're apart because someone in a file downloaded from this tree
 * has the same ID in both.
 */
export type Details = Readonly<Record<'file' | 'tree', ReadonlyMap<string, Person>>>

/** One of the file's people beside whoever they may be in the tree, for the owner to say. */
export function MatchCard({
  person: { file, matches },
  fileGraph,
  graph,
  details,
  choice,
  takenFrom,
  onChoose,
}: {
  person: MatchedPerson
  fileGraph: TreeGraph
  graph: TreeGraph
  details: Details
  /** The tree's person they are, null for someone else, or undefined when not yet answered. */
  choice: string | null | undefined
  /** The name of another of the file's people already matched with one in the tree. */
  takenFrom: (personId: string) => string | undefined
  onChoose: (choice: string | null) => void
}) {
  const radios = useId()
  const own = fileGraph.people.find(({ id }) => id === file)
  return (
    <li>
      <fieldset className={CARD} data-file={file}>
        {/* Floated, so the legend sits inside the card's border rather than on it. */}
        <legend className="float-left w-full text-lg font-semibold text-ink">
          {own?.name || NO_NAME}
        </legend>
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <div className="flex min-w-0 flex-col text-ink">
            <span className="text-sm text-quiet">In the file</span>
            <Someone graph={fileGraph} personId={file} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {matches.map((match) => (
              <Match
                key={match.person}
                match={match}
                fileGraph={fileGraph}
                graph={graph}
                details={details}
                only={matches.length === 1}
                radios={radios}
                chosen={choice === match.person}
                takenFrom={takenFrom(match.person)}
                onChoose={() => {
                  onChoose(match.person)
                }}
              />
            ))}
          </div>
        </div>
        <Option
          name={radios}
          checked={choice === null}
          onChoose={() => {
            onChoose(null)
          }}
        >
          Someone else: add them as a new person
        </Option>
      </fieldset>
    </li>
  )
}

function Match({
  match,
  fileGraph,
  graph,
  details,
  only,
  radios,
  chosen,
  takenFrom,
  onChoose,
}: {
  match: ImportProposal['matches'][number]
  fileGraph: TreeGraph
  graph: TreeGraph
  details: Details
  /** Whether they have no other match, so its button needs no name. */
  only: boolean
  radios: string
  chosen: boolean
  takenFrom: string | undefined
  onChoose: () => void
}) {
  const { tree } = useTree()
  const [comparing, setComparing] = useState(false)
  const person = graph.people.find(({ id }) => id === match.person)
  const [theirs, own] = [details.file.get(match.file), details.tree.get(match.person)]
  const conflicts = useMemo(
    // In that order, so what the tree has comes first in each.
    () => (theirs && own && match.differs.length > 0 ? mergeConflicts(own, theirs) : []),
    [theirs, own, match],
  )
  const { alike, unlike } = reasonWords(match.reasons)
  const name = person?.name || NO_NAME
  const years = person && lifeYears(person)
  const who = years === undefined ? name : `${name}, ${years}`
  return (
    <div className="flex min-w-0 flex-col gap-2 text-ink">
      <div className="flex min-w-0 flex-col">
        <span className="text-sm text-quiet">In the tree</span>
        <Link
          to="/trees/$treeId/people/$personId"
          params={{ treeId: tree.treeId, personId: match.person }}
          className={`self-start ${LINK}`}
        >
          {name}
        </Link>
        <Someone graph={graph} personId={match.person} />
      </div>
      <div className="flex flex-col gap-1 text-sm text-quiet">
        {alike.length > 0 && <p>Alike: {alike.join(', ')}</p>}
        {unlike.length > 0 && <p>Unlike: {unlike.join(', ')}</p>}
      </div>
      {conflicts.map((conflict) => {
        const {
          title,
          options: [inTree, inFile],
        } = conflictWords(conflict)
        return (
          <p key={conflict.fact}>
            {`${title}: ${inFile} in the file, ${inTree} in the tree. The tree's stays.`}
          </p>
        )
      })}
      {theirs && own && (
        <>
          <button
            type="button"
            aria-expanded={comparing}
            aria-label={only ? undefined : `Compare all details with ${who}`}
            onClick={() => {
              setComparing(!comparing)
            }}
            className={`self-start ${PILL}`}
          >
            Compare all details
          </button>
          {comparing && (
            <ComparisonTable
              heads={['In the file', 'In the tree']}
              rows={compareRecords(theirs, own, fileGraph, graph)}
            />
          )}
        </>
      )}
      {takenFrom !== undefined && (
        <p className="text-sm text-quiet">Already matched with {takenFrom} in the file.</p>
      )}
      <Option name={radios} checked={chosen} disabled={takenFrom !== undefined} onChoose={onChoose}>
        {`The same person as ${who}`}
      </Option>
    </div>
  )
}

/** Life years and closest family, to tell people of one name apart. */
function Someone({ graph, personId }: { graph: TreeGraph; personId: string }) {
  const person = graph.people.find(({ id }) => id === personId)
  const years = person && lifeYears(person)
  return (
    <>
      {years !== undefined && <span>{years}</span>}
      {familyHints(graph, personId).map((hint) => (
        <span key={hint} className="text-sm text-quiet">
          {hint}
        </span>
      ))}
    </>
  )
}

function Option({
  name,
  checked,
  disabled = false,
  onChoose,
  children,
}: {
  name: string
  checked: boolean
  disabled?: boolean
  onChoose: () => void
  children: string
}) {
  return (
    <label className={`flex min-h-11 items-center gap-3 ${disabled ? 'text-quiet' : 'text-ink'}`}>
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className="size-5 shrink-0 accent-accent"
      />
      {children}
    </label>
  )
}
