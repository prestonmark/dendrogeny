import { findRelationships, type Relationship } from '@dendrogeny/domain'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo } from 'react'
import { peopleIndex } from '../search/people-index.ts'
import { PersonField } from '../search/PersonField.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { familyGraphOf } from '../trees/family-graph.ts'
import { useTree } from '../trees/tree-context.tsx'
import { CARD, LINK } from '../ui.tsx'

const route = getRouteApi('/_app/trees/$treeId/relationship')

const ACTION =
  'inline-flex min-h-11 items-center justify-center rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/**
 * The relationship finder (#88): how the second person is related to the first, in plain
 * English, each way with its path. Both people are in the address, so a result can be shared
 * with other members of the tree.
 */
export function RelationshipPage() {
  usePageTitle('Relationship')
  const search = route.useSearch()
  const navigate = useNavigate()
  const { tree, graph } = useTree()
  const { people } = peopleIndex(graph)
  const known = (id: string | undefined) => (id !== undefined && people.has(id) ? id : undefined)

  // The first person is whoever the address names, else you, else the home person.
  const a = known(search.a) ?? known(tree.personId) ?? known(tree.homePersonId)
  const b = known(search.b)

  const show = (next: { a: string | undefined; b: string | undefined }) => {
    void navigate({
      to: '/trees/$treeId/relationship',
      params: { treeId: tree.treeId },
      search: next,
    })
  }

  // A default first person goes in the address too, so a copied address shows the same.
  useEffect(() => {
    if (a !== undefined && search.a !== a) {
      void navigate({
        to: '/trees/$treeId/relationship',
        params: { treeId: tree.treeId },
        search: { a, b: search.b },
        replace: true,
      })
    }
  }, [a, search.a, search.b, navigate, tree.treeId])

  return (
    <>
      <PageHeading>How are we related?</PageHeading>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <PersonField
          key={`a-${a ?? ''}`}
          graph={graph}
          label="First person"
          personId={a}
          onPick={(personId) => {
            show({ a: personId, b })
          }}
        />
        <button
          type="button"
          className={`${ACTION} self-start sm:self-auto`}
          onClick={() => {
            show({ a: b, b: a })
          }}
        >
          Swap
        </button>
        <PersonField
          key={`b-${b ?? ''}`}
          graph={graph}
          label="Second person"
          personId={b}
          onPick={(personId) => {
            show({ a, b: personId })
          }}
        />
      </div>
      {a !== undefined && b !== undefined ? (
        <Results a={a} b={b} />
      ) : (
        <p className="text-quiet">Choose two people to see how they&apos;re related.</p>
      )}
    </>
  )
}

function Results({ a, b }: { a: string; b: string }) {
  const { graph } = useTree()
  const headingId = useId()
  const { people } = peopleIndex(graph)
  const relationships = useMemo(() => findRelationships(familyGraphOf(graph), a, b), [graph, a, b])
  const nameOf = (id: string) => people.get(id)?.name || 'the person with no name recorded'
  const [first] = relationships

  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        How they are related
      </h2>
      {first?.kind === 'same-person' ? (
        <p className="text-ink">You&apos;ve chosen the same person twice.</p>
      ) : first === undefined || first.kind === 'none' ? (
        <p className="text-ink">
          {capitalise(nameOf(a))} and {nameOf(b)} aren&apos;t related, as far as this tree shows.
        </p>
      ) : (
        <ol aria-label="Relationships" className="flex flex-col gap-5">
          {relationships.map((relationship, index) => (
            <li key={index} className="flex flex-col gap-2">
              <p className="font-semibold text-ink">
                {sentence(relationship, nameOf(a), nameOf(b))}
              </p>
              <Path path={relationship.path} />
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** What b is to a, as a sentence: "Moss is Hazel's first cousin." */
function sentence(relationship: Relationship, a: string, b: string): string {
  if (relationship.kind === 'marriage') return `${capitalise(b)} is related to ${a} by marriage.`
  return `${capitalise(b)} is ${a}'s ${relationship.name}.`
}

/** The people from the first to the second, each a parent, child or partner of the next. */
function Path({ path }: { path: readonly string[] }) {
  const { tree, graph } = useTree()
  const { people } = peopleIndex(graph)
  return (
    <ol aria-label="Path" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {path.map((personId, index) => (
        <li key={`${personId}-${String(index)}`} className="flex items-center gap-2">
          {index > 0 && (
            <span aria-hidden="true" className="text-quiet">
              →
            </span>
          )}
          <Link
            to="/trees/$treeId/people/$personId"
            params={{ treeId: tree.treeId, personId }}
            className={LINK}
          >
            {people.get(personId)?.name || 'No name recorded'}
          </Link>
        </li>
      ))}
    </ol>
  )
}
