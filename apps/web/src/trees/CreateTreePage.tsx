import type { Me } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type SubmitEvent } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { meKey, useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, LINK, SESSION_ENDED } from '../ui.tsx'
import { TREE_LIMIT } from './tree-name.ts'
import { TreeNameField, useTreeName } from './TreeNameField.tsx'

const OWNERS_ONLY = 'Only tree owners can create trees.'

function createFailure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.status === 403) return OWNERS_ONLY
    if (error.code === 'tree_limit') return TREE_LIMIT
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
  const treeName = useTreeName()
  const [failure, setFailure] = useState<string>()

  const create = useMutation({
    mutationFn: (name: string) => api.createTree(user.accessToken, name),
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
    const name = treeName.check()
    if (name !== undefined) create.mutate(name)
  }

  const ownsATree = me.data?.trees.some((tree) => tree.role === 'owner') ?? false
  const cancel = (
    <Link to="/" className={`self-start sm:self-center ${LINK}`}>
      Cancel
    </Link>
  )

  return (
    <SitePage>
      <PageHeading>Create a tree</PageHeading>
      {me.isPending ? (
        <Loading>Loading your trees…</Loading>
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
          <TreeNameField label="Tree name" treeName={treeName} />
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
