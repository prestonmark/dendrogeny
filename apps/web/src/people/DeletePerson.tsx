import { personDeletionEffects, type TreeGraph, type TreeSummary } from '@dendrogeny/domain'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { graphKey } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, PILL } from '../ui.tsx'
import { isConflict, saveFailure } from './failures.ts'
import { storeLink } from './links.ts'

const NO_NAME = 'someone with no name recorded'

/** Such as "Rowan Quince, Willow Quince and someone with no name recorded". */
function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/**
 * What else deleting the person changes, in sentences: the families they leave, a family
 * left empty, and the links to them that go (#90). As the API does it (ADR 0009).
 */
export function deletionSentences(
  graph: TreeGraph,
  tree: Pick<TreeSummary, 'homePersonId' | 'personId'>,
  personId: string,
): string[] {
  const names = new Map(graph.people.map((person) => [person.id, person.name || NO_NAME]))
  const named = (ids: readonly string[]) => listOf(ids.map((id) => names.get(id) ?? NO_NAME))
  const effects = personDeletionEffects(graph, personId)
  const sentences: string[] = []
  for (const family of effects.asPartner) {
    if (family.deleted) continue
    sentences.push(
      `They leave their family with ${named([...family.partners, ...family.children])}.`,
    )
  }
  for (const family of effects.asChild) {
    if (family.deleted) continue
    sentences.push(
      family.parents.length > 0
        ? `They're no longer a child of ${named(family.parents)}.`
        : `They leave the family they're a child in, with ${named(family.siblings)}.`,
    )
  }
  const emptied = [...effects.asPartner, ...effects.asChild].filter((family) => family.deleted)
  if (emptied.length === 1) sentences.push('A family with no one else in it is deleted.')
  if (emptied.length > 1) {
    sentences.push(`${String(emptied.length)} families with no one else in them are deleted.`)
  }
  if (tree.homePersonId === personId) {
    sentences.push(
      "They're the tree's home person, so the tree will have none until an owner chooses one.",
    )
  }
  if (tree.personId === personId) sentences.push('You said this is you, so that link goes.')
  sentences.push('Anyone else who said this is them loses that link.')
  return sentences
}

/** The person page's Delete button, and the dialog that confirms it. */
export function DeletePerson({ personId }: { personId: string }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={button}
        type="button"
        className={PILL}
        onClick={() => {
          setOpen(true)
        }}
      >
        Delete
      </button>
      {open && (
        <DeleteDialog
          personId={personId}
          onClose={() => {
            setOpen(false)
            button.current?.focus()
          }}
        />
      )}
    </>
  )
}

/**
 * A native modal dialog (ADR 0010) listing what else changes, then deleting the person at the
 * version loaded and opening the tree, which says they've gone.
 */
function DeleteDialog({ personId, onClose }: { personId: string; onClose: () => void }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [failure, setFailure] = useState<string>()
  const { treeId } = tree
  const name = graph.people.find((person) => person.id === personId)?.name || 'this person'

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // The same query as the page's details, so it's usually loaded already.
  const record = useQuery({
    queryKey: ['person', treeId, personId, graph.treeVersion],
    queryFn: () => api.fetchPerson(user.accessToken, treeId, personId),
  })

  const remove = useMutation({
    mutationFn: async (version: number) => {
      await api.saveChanges(user.accessToken, treeId, [
        { action: 'delete', type: 'person', id: personId, version },
      ])
    },
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async () => {
      // The API removed the links to them too.
      if (tree.homePersonId === personId) storeLink(queryClient, treeId, 'homePersonId', null)
      if (tree.personId === personId) storeLink(queryClient, treeId, 'personId', null)
      // Away from their page first, so it never says they can't be found.
      await navigate({
        to: '/trees/$treeId',
        params: { treeId },
        state: { deletedPersonName: name },
      })
      await queryClient.refetchQueries({ queryKey: graphKey(treeId) })
    },
    onError: (error) => {
      if (isConflict(error)) {
        setFailure(
          'Someone else changed this person just now. Check their page, then delete them again if you still want to.',
        )
        void queryClient.invalidateQueries({ queryKey: ['person', treeId, personId] })
        return
      }
      setFailure(
        saveFailure(error, {
          forbidden: 'You can no longer delete people in this tree.',
          otherwise: "We couldn't delete this person. Please try again.",
        }),
      )
    },
  })

  const sentences = deletionSentences(graph, tree, personId)
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (remove.isPending) event.preventDefault()
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100%-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-xl backdrop:bg-page/80"
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold">
          Delete {name}?
        </h2>
        <p>This can&apos;t be undone. Deleting them also changes the tree:</p>
        <ul className="flex list-disc flex-col gap-1 pl-6">
          {sentences.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="danger"
            disabled={record.data === undefined || remove.isPending}
            onClick={() => {
              if (record.data) remove.mutate(record.data.version)
            }}
          >
            {remove.isPending ? 'Deleting…' : `Delete ${name}`}
          </Button>
          <Button
            variant="secondary"
            disabled={remove.isPending}
            onClick={() => {
              dialog.current?.close()
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}
