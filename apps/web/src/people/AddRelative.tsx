import {
  addRelativeChanges,
  hasAtLeastRole,
  relativeOptions,
  type RelativeKind,
  type RelativeOption,
  type TreeGraph,
} from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useId, useMemo, useState } from 'react'
import { ApiError } from '../api.ts'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { isConflict, saveFailure } from './failures.ts'
import type { PersonContent } from './person-form.ts'
import { PersonForm } from './PersonForm.tsx'

const KIND_WORDS: Record<RelativeKind, string> = {
  parent: 'parent',
  partner: 'partner',
  child: 'child',
  sibling: 'brother or sister',
}

const CHANGED = 'Someone else changed this family just now. Check where they go, then save again.'

/** The family chosen, freshly loaded, no longer has room for the new person. */
class FamilyChanged extends Error {}

const NO_NAME = 'someone with no name recorded'

/** Such as "Willow Quince, Fern Brightwater and someone with no name recorded". */
function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/** A place for the new person, in words. */
export function optionLabel(
  graph: TreeGraph,
  personId: string,
  kind: RelativeKind,
  option: RelativeOption,
): string {
  const names = new Map(graph.people.map((person) => [person.id, person.name || NO_NAME]))
  const named = (ids: readonly string[]) => listOf(ids.map((id) => names.get(id) ?? NO_NAME))
  const { familyId, partners, children } = option
  switch (kind) {
    case 'parent':
      if (familyId === undefined) {
        return 'In a family of their own, such as for an adoptive or step parent'
      }
      return partners.length > 0
        ? `Alongside ${named(partners)}`
        : `As a parent of ${named(children)}`
    case 'partner':
      if (familyId === undefined) return 'With no children yet'
      return children.length > 0
        ? `As the other parent of ${named(children)}`
        : 'In their family with no one else recorded'
    case 'child': {
      const others = partners.filter((partner) => partner !== personId)
      return others.length > 0 ? `With ${named(others)}` : 'With no other parent recorded'
    }
    case 'sibling': {
      if (partners.length === 0) return 'In the same family, with no parents recorded'
      const parents =
        partners.length === 1 && option.sibling === 'half'
          ? `${named(partners)}, other parent not recorded`
          : named(partners)
      return `A child of ${parents}${option.sibling === 'half' ? ' (half brother or sister)' : ''}`
    }
  }
}

const keyOf = (option: RelativeOption) =>
  option.familyId ?? `new:${option.partners.join(',')}:${option.children.join(',')}`

/**
 * Adding a parent, partner, child or brother or sister of someone (#91): where they go, then
 * the person form. Saving loads the family joined, if any, and sends the new person and the
 * family together in one request, then opens the tree on them.
 */
export function AddRelative({
  personId,
  kind,
  familyId,
}: {
  personId: string
  kind: RelativeKind
  /** The family chosen in the tree view, if any. */
  familyId: string | undefined
}) {
  usePageTitle('Add a relative')
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { treeId } = tree
  const groupId = useId()
  // Made once, so trying again after a failure can't add the same person or family twice.
  const [newPersonId] = useState(() => crypto.randomUUID())
  const [newFamilyId] = useState(() => crypto.randomUUID())
  const [chosen, setChosen] = useState<string | undefined>(familyId)
  const [failure, setFailure] = useState<string>()

  const person = graph.people.find((candidate) => candidate.id === personId)
  const options = useMemo(() => relativeOptions(graph, personId, kind), [graph, personId, kind])
  const option = options.find((each) => keyOf(each) === chosen) ?? options[0]

  const save = useMutation({
    mutationFn: async ({ record, place }: { record: PersonContent; place: RelativeOption }) => {
      let family
      if (place.familyId !== undefined) {
        try {
          family = await api.fetchFamily(user.accessToken, treeId, place.familyId)
        } catch (error) {
          throw error instanceof ApiError && error.status === 404 ? new FamilyChanged() : error
        }
      }
      const changes = addRelativeChanges(kind, place, record, { family, newFamilyId })
      if (!changes) throw new FamilyChanged()
      await api.saveChanges(user.accessToken, treeId, changes)
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: (_, { record }) => {
      void navigate({
        to: '/trees/$treeId',
        params: { treeId },
        search: { person: record.id },
        state: { addedPersonId: record.id },
      })
    },
    onError: (error) => {
      if (error instanceof FamilyChanged || isConflict(error)) {
        setFailure(CHANGED)
        // The places on offer may have changed too.
        void queryClient.refetchQueries({ queryKey: graphKey(treeId) })
        return
      }
      setFailure(
        saveFailure(error, {
          forbidden: 'You can no longer add people to this tree.',
          otherwise: "We couldn't save this person. Please try again.",
        }),
      )
    },
  })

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
        <PageHeading>Add a relative</PageHeading>
        <p className="text-quiet">Only editors and owners can add people to this tree.</p>
        {theirPage('Back to their page')}
      </>
    )
  }

  const name = person.name || 'someone with no name recorded'
  const hasParents = graph.families.some((family) =>
    family.children.some((child) => child.personId === personId),
  )
  return (
    <>
      <PageHeading>
        Add a {KIND_WORDS[kind]} of {name}
      </PageHeading>
      {options.length > 1 && option && (
        <div
          role="radiogroup"
          aria-labelledby={groupId}
          className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5"
        >
          <h2 id={groupId} className="px-1 text-lg font-semibold text-ink">
            Where they go
          </h2>
          {options.map((each) => (
            <label key={keyOf(each)} className="flex min-h-11 items-center gap-3 text-ink">
              <input
                type="radio"
                name={groupId}
                checked={keyOf(each) === keyOf(option)}
                onChange={() => {
                  setChosen(keyOf(each))
                }}
                className="size-5 shrink-0 accent-accent"
              />
              {optionLabel(graph, personId, kind, each)}
            </label>
          ))}
        </div>
      )}
      {options.length === 1 && kind === 'parent' && hasParents && (
        <p className="text-quiet">
          {name} already has two parents recorded, so this parent will be in a family of their own,
          such as for an adoptive or step parent.
        </p>
      )}
      <PersonForm
        personId={newPersonId}
        saving={save.isPending}
        failure={failure}
        onSave={(record) => {
          if (option) save.mutate({ record, place: option })
        }}
        cancel={theirPage('Cancel')}
      />
    </>
  )
}
