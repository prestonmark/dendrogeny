import { hasAtLeastRole } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { LINK } from '../ui.tsx'
import { AddRelative } from './AddRelative.tsx'
import { saveFailure } from './failures.ts'
import type { PersonContent } from './person-form.ts'
import { PersonForm } from './PersonForm.tsx'

const route = getRouteApi('/_app/trees/$treeId/people/new')

/**
 * Adds a person: a relative of someone, when the address says whose and what kind (#91), or
 * else someone not yet linked to anyone (#89).
 */
export function AddPersonPage() {
  const { of, as, family } = route.useSearch()
  if (of !== undefined && as !== undefined) {
    return <AddRelative key={`${of}:${as}`} personId={of} kind={as} familyId={family} />
  }
  return <AddUnlinkedPerson />
}

/**
 * Adds a person who isn't yet linked to anyone (#89), such as the first person in a tree.
 * Saving sends one change, refreshes the graph, then opens the tree on them.
 */
function AddUnlinkedPerson() {
  usePageTitle('Add a person')
  const { tree, graph } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { treeId } = tree
  // Made once, so trying again after a failure can't add the same person twice.
  const [personId] = useState(() => crypto.randomUUID())
  // Fixed when the page opens: saving makes the tree no longer empty.
  const [first] = useState(() => graph.people.length === 0)
  const [failure, setFailure] = useState<string>()

  const save = useMutation({
    mutationFn: async (record: PersonContent) => {
      await api.saveChanges(user.accessToken, treeId, [
        { action: 'create', type: 'person', record },
      ])
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: (_, record) => {
      void navigate({
        to: '/trees/$treeId',
        params: { treeId },
        search: { person: record.id },
        state: { addedPersonId: record.id },
      })
    },
    onError: (error) => {
      setFailure(
        saveFailure(error, {
          forbidden: 'You can no longer add people to this tree.',
          otherwise: "We couldn't save this person. Please try again.",
        }),
      )
    },
  })

  const backToTree = (
    <Link to="/trees/$treeId" params={{ treeId }} className={`self-start ${LINK}`}>
      {hasAtLeastRole(tree.role, 'editor') ? 'Cancel' : 'Back to the tree'}
    </Link>
  )

  if (!hasAtLeastRole(tree.role, 'editor')) {
    return (
      <>
        <PageHeading>Add a person</PageHeading>
        <p className="text-quiet">Only editors and owners can add people to this tree.</p>
        {backToTree}
      </>
    )
  }

  return (
    <>
      <PageHeading>{first ? 'Add the first person' : 'Add a person'}</PageHeading>
      {first && (
        <p className="text-quiet">Start with anyone: yourself, or the person the tree is about.</p>
      )}
      <PersonForm
        personId={personId}
        saving={save.isPending}
        failure={failure}
        onSave={(record) => {
          save.mutate(record)
        }}
        cancel={backToTree}
      />
    </>
  )
}
