import { createTreeRequestSchema, MAX_TREE_NAME_LENGTH, type Me } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react'
import { ApiError } from '../api.ts'
import { SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { meKey, useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, FIELD, LABEL, LINK, SESSION_ENDED, Status } from '../ui.tsx'

const OWNERS_ONLY = 'Only tree owners can create trees.'

function createFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.status === 403) return OWNERS_ONLY
    if (error.code === 'tree_limit') {
      return 'You already own 20 trees, the most anyone can. Delete one to make room.'
    }
  }
  return "We couldn't create the tree. Please try again."
}

/**
 * Creating a tree (#109, ADR 0011), for anyone who owns one already. The new tree opens empty,
 * ready for its first person.
 */
export function CreateTreePage() {
  usePageTitle('Create a tree')
  const me = useMe()
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const fieldId = useId()
  const errorId = `${fieldId}-error`
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const [failure, setFailure] = useState<string>()
  /** Focus goes to the field when the name it holds is refused. */
  const focusField = useRef(false)

  useEffect(() => {
    if (!focusField.current) return
    focusField.current = false
    field.current?.focus()
  })

  const create = useMutation({
    mutationFn: (treeName: string) => api.createTree(user.accessToken, treeName),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async (tree) => {
      queryClient.setQueryData<Me>(meKey, (old) => old && { ...old, trees: [...old.trees, tree] })
      await navigate({ to: '/trees/$treeId', params: { treeId: tree.treeId } })
      void queryClient.invalidateQueries({ queryKey: meKey })
    },
    onError: (caught) => {
      setFailure(createFailure(caught))
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const parsed = createTreeRequestSchema.safeParse({ name })
    if (!parsed.success) {
      setError(
        name.trim() === ''
          ? 'Give the tree a name.'
          : `Keep the name to ${String(MAX_TREE_NAME_LENGTH)} characters or fewer.`,
      )
      focusField.current = true
      return
    }
    setError(undefined)
    create.mutate(parsed.data.name)
  }

  const ownsATree = me.data?.trees.some((tree) => tree.role === 'owner') ?? false
  const cancel = (
    <Link to="/" className={`self-start ${LINK}`}>
      Cancel
    </Link>
  )

  return (
    <SitePage>
      <PageHeading>Create a tree</PageHeading>
      {me.isPending ? (
        <Status>Loading your trees…</Status>
      ) : me.isError ? (
        <LoadError error={me.error} what="your trees" onRetry={() => void me.refetch()} />
      ) : !ownsATree ? (
        <>
          <p className="text-ink">{OWNERS_ONLY}</p>
          <Link to="/" className={`self-start ${LINK}`}>
            Your trees
          </Link>
        </>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-quiet">
            You&apos;ll be its owner, and no one else can see it until you invite them.
          </p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fieldId} className={LABEL}>
              Tree name
            </label>
            {error !== undefined && (
              <p id={errorId} className="text-sm font-semibold text-danger">
                {error}
              </p>
            )}
            <input
              ref={field}
              id={fieldId}
              type="text"
              autoComplete="off"
              value={name}
              aria-invalid={error !== undefined || undefined}
              aria-describedby={error !== undefined ? errorId : undefined}
              onChange={(event) => {
                setName(event.target.value)
                setError(undefined)
              }}
              className={`${FIELD} sm:max-w-md ${error !== undefined ? 'border-danger' : ''}`}
            />
          </div>
          {failure !== undefined && <Alert>{failure}</Alert>}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create tree'}
            </Button>
            {cancel}
          </div>
        </form>
      )}
    </SitePage>
  )
}
