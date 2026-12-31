import type { CloneFailure, Me, TreeSummary } from '@dendrogeny/domain'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type SubmitEvent } from 'react'
import { ApiError } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { useAlive } from '../manage/useAlive.ts'
import { BUSY } from '../people/failures.ts'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { graphKey, meKey, useMe } from '../shell/queries.ts'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, LINK, SESSION_ENDED, sleep } from '../ui.tsx'
import { useTree } from './tree-context.tsx'
import { copyName, TREE_LIMIT } from './tree-name.ts'
import { TreeNameField, useTreeName } from './TreeNameField.tsx'

/** How long to wait between checks on the job. */
const POLL_MS = 2000

const FAILURES: Record<CloneFailure, string> = {
  source_changed: 'The tree kept changing while it was being copied, so nothing was copied.',
  timed_out: "Copying took too long and stopped, so the copy isn't complete.",
  internal_error: "Something went wrong, so the copy isn't complete.",
}

/** What the API's refusal to start means to the member. */
function refusal(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    if (error.status === 403) {
      return 'You need to be a member of this tree, and to own a tree, to clone it.'
    }
    if (error.code === 'tree_limit') return TREE_LIMIT
    const busy = error.code === undefined ? undefined : BUSY[error.code]
    if (busy !== undefined) return busy
  }
  return "We couldn't clone the tree. Please try again."
}

type State =
  | { kind: 'naming'; message?: string }
  | { kind: 'copying' }
  /** The copy failed. The owner deletes what there is of it, then clones again (ADR 0014). */
  | { kind: 'failed'; message: string; copy: TreeSummary }
  /** The job couldn't be followed, so how it went isn't known. */
  | { kind: 'lost'; message: string; copy: TreeSummary }

/**
 * Cloning the tree (#219, ADR 0014), for any member who owns a tree: naming the copy, following
 * the job while it's made, then opening it.
 */
export function ClonePage() {
  usePageTitle('Clone this tree')
  const { tree } = useTree()
  const { api } = useServices()
  const { user } = useSession()
  const me = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const isAlive = useAlive()
  const treeName = useTreeName(copyName(tree.name))
  const [state, setState] = useState<State>({ kind: 'naming' })

  async function run(name: string) {
    setState({ kind: 'copying' })
    let started
    try {
      started = await api.startClone(user.accessToken, tree.treeId, name)
    } catch (error) {
      if (isAlive()) setState({ kind: 'naming', message: refusal(error) })
      return
    }
    const copy = started.tree
    // The copy is theirs already, so it joins their list of trees, wherever they go next.
    queryClient.setQueryData<Me>(meKey, (old) => old && { ...old, trees: [...old.trees, copy] })

    // Followed to the end even if they leave the page, so that the copy fills in if they've
    // already opened it. Only someone still here is taken to it.
    let job = started.clone
    for (let checks = 0; job.state === 'running'; checks += 1) {
      if (checks > 0) await sleep(POLL_MS)
      try {
        job = await api.fetchClone(user.accessToken, copy.treeId, job.id)
      } catch (error) {
        const message =
          error instanceof ApiError && error.status === 401
            ? SESSION_ENDED
            : "We couldn't check on the copy. It may still be going: open it in a minute or two to see."
        if (isAlive()) setState({ kind: 'lost', message, copy })
        return
      }
    }

    // Anything loaded from the copy while it was being made is out of date, and their list now
    // has its home person, which is where it opens.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: graphKey(copy.treeId) }),
      queryClient.invalidateQueries({ queryKey: meKey }),
    ])
    if (!isAlive()) return
    if (job.state === 'failed') {
      setState({ kind: 'failed', message: FAILURES[job.failure], copy })
      return
    }
    const { people, families, sources } = job.copied
    await navigate({
      to: '/trees/$treeId',
      params: { treeId: copy.treeId },
      state: { clonedTree: { people, families, sources } },
    })
  }

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const name = treeName.check()
    if (name !== undefined) void run(name)
  }

  const ownsATree = me.data?.trees.some((each) => each.role === 'owner') ?? false
  if (!ownsATree) {
    return (
      <>
        <PageHeading>Clone this tree</PageHeading>
        <p className="text-ink">Only people who own a tree can clone one.</p>
        <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
          Back to the tree
        </Link>
      </>
    )
  }

  return (
    <>
      <PageHeading>Clone this tree</PageHeading>
      <p className="text-ink">
        This makes a new tree with a copy of everyone in {tree.name}, and its families and sources.
        You&apos;ll be its owner, and no one else can see it until you invite them.
      </p>
      <p className="text-quiet">
        Members, &quot;This is me&quot; links and history aren&apos;t copied. Later changes to one
        tree don&apos;t reach the other.
      </p>
      {state.kind === 'naming' && (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <TreeNameField label="New tree's name" treeName={treeName} />
          {state.message !== undefined && <Alert>{state.message}</Alert>}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
            <Button type="submit">Clone tree</Button>
            <Link
              to="/trees/$treeId"
              params={{ treeId: tree.treeId }}
              className={`self-start sm:self-center ${LINK}`}
            >
              Cancel
            </Link>
          </div>
        </form>
      )}
      {state.kind === 'copying' && (
        <LongWait>
          Copying… A large tree can take a minute or two. You can leave this page: the copy is
          already in your list of trees, and fills in when it&apos;s done.
        </LongWait>
      )}
      {state.kind === 'failed' && (
        <>
          <Alert>
            {state.message} Delete the copy from its Manage page, then clone the tree again.
          </Alert>
          <Link
            to="/trees/$treeId/manage"
            params={{ treeId: state.copy.treeId }}
            className={`self-start ${LINK}`}
          >
            Manage {state.copy.name}
          </Link>
        </>
      )}
      {state.kind === 'lost' && (
        <>
          <Alert>{state.message}</Alert>
          <Link
            to="/trees/$treeId"
            params={{ treeId: state.copy.treeId }}
            className={`self-start ${LINK}`}
          >
            Open {state.copy.name}
          </Link>
        </>
      )}
    </>
  )
}
