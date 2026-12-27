import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { storeLink } from '../people/links.ts'
import { failureMessage } from '../people/PersonActions.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert } from '../ui.tsx'
import { useTree } from './tree-context.tsx'

/**
 * Says that the person just added is in the tree, and offers "This is me", since the first
 * person someone adds is often themselves (#89).
 */
export function AddedNotice({ personId }: { personId: string }) {
  const { api } = useServices()
  const { user } = useSession()
  const { tree, graph } = useTree()
  const queryClient = useQueryClient()
  const [failure, setFailure] = useState<string>()
  const status = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    status.current?.focus()
  })

  const mine = useMutation({
    mutationFn: () => api.setMyPerson(user.accessToken, tree.treeId, personId),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: (link) => {
      storeLink(queryClient, tree.treeId, 'personId', link.personId)
      moveFocus.current = true
    },
    onError: (error) => {
      setFailure(failureMessage(error))
    },
  })

  const name = graph.people.find((person) => person.id === personId)?.name
  const isMe = tree.personId === personId
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <div ref={status} role="status" tabIndex={-1} className="text-ink focus:outline-none">
        <p>{name ? `${name} is in the tree.` : 'They are in the tree.'}</p>
        {isMe && <p>This is you.</p>}
      </div>
      {!isMe && (
        <button
          type="button"
          disabled={mine.isPending}
          onClick={() => {
            mine.mutate()
          }}
          className="inline-flex min-h-11 items-center self-start rounded-full border border-quiet bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-highlight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
        >
          This is me
        </button>
      )}
      {failure !== undefined && <Alert>{failure}</Alert>}
    </div>
  )
}
