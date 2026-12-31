import type { ClearFailure, ClearJob } from '@dendrogeny/domain'
import { useId, useState, type SubmitEvent } from 'react'
import { ApiError, type Api } from '../api.ts'
import { LongWait } from '../brand/Loading.tsx'
import { Alert, Button, FIELD, LABEL, SESSION_ENDED, sleep } from '../ui.tsx'
import { useAlive } from './useAlive.ts'

const ONLY_TREE =
  'This is the only tree you own. Create another tree before deleting this one, so you can still create trees.'

const FAILURES: Record<ClearFailure, string> = {
  timed_out: 'Deleting stopped before it finished. Delete the tree again to remove the rest.',
  internal_error: 'Something went wrong while deleting. Delete the tree again to remove the rest.',
}

const REFUSALS: Record<string, string> = {
  last_owned_tree: ONLY_TREE,
  import_in_progress: 'An import is running. Wait for it to finish, then delete the tree.',
  clear_in_progress: 'The tree is being cleared. Wait for it to finish, then delete it.',
  clone_in_progress: 'The tree is still being copied. Wait for it to finish, then delete it.',
}

type State = { kind: 'confirming'; message?: string } | { kind: 'deleting' }

export interface DeleteSectionProps {
  api: Api
  accessToken: string
  treeId: string
  treeName: string
  /** Whether the owner owns another tree; the only one they own can't be deleted. */
  ownsAnotherTree: boolean
  /**
   * Starts the deletion with the typed name. By default the owner's route; the admin's page
   * passes the admin's (#125).
   */
  start?: (confirm: string) => Promise<ClearJob>
  /** How long to wait between checks on the job. */
  pollMs?: number
  /** Called once the tree has gone. */
  onDeleted: () => void
}

/**
 * Deleting the whole tree (#109), once the owner has typed its exact name, then following the
 * deletion until the tree has gone.
 */
export function DeleteSection({
  api,
  accessToken,
  treeId,
  treeName,
  ownsAnotherTree,
  start = (confirm) => api.startDeletion(accessToken, treeId, confirm),
  pollMs = 2000,
  onDeleted,
}: DeleteSectionProps) {
  const [state, setState] = useState<State>({ kind: 'confirming' })
  const [typed, setTyped] = useState('')
  const isAlive = useAlive()
  const inputId = useId()
  // Exactly the name, as the API checks it: no trimming or folding of case.
  const confirmed = typed === treeName

  const fail = (message: string) => {
    if (isAlive()) setState({ kind: 'confirming', message })
  }

  async function run() {
    setState({ kind: 'deleting' })
    let deletionId: string
    try {
      deletionId = (await start(typed)).id
    } catch (error) {
      fail(refusal(error))
      return
    }
    while (isAlive()) {
      let job
      try {
        job = await api.fetchDeletion(accessToken, treeId, deletionId)
      } catch (error) {
        fail(
          error instanceof ApiError && error.status === 401
            ? SESSION_ENDED
            : "We couldn't check on the deletion. Reload the page to see how it went.",
        )
        return
      }
      if (!isAlive()) return
      if (job.state === 'done') {
        onDeleted()
        return
      }
      if (job.state === 'failed') {
        fail(FAILURES[job.failure])
        return
      }
      await sleep(pollMs)
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault()
    if (confirmed) void run()
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-quiet">
        Deleting removes {treeName} and everything in it, for every member. This can&apos;t be
        undone.
      </p>
      {!ownsAnotherTree ? (
        <p className="text-ink">{ONLY_TREE}</p>
      ) : state.kind === 'deleting' ? (
        <LongWait>Deleting… A large tree can take a minute or two.</LongWait>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={inputId} className={LABEL}>
            Type the tree&apos;s name, {treeName}, to confirm
          </label>
          <input
            id={inputId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value)
            }}
            className={`${FIELD} sm:max-w-sm`}
          />
          {state.message !== undefined && <Alert>{state.message}</Alert>}
          <Button type="submit" variant="danger" disabled={!confirmed}>
            Delete the tree
          </Button>
        </form>
      )}
    </div>
  )
}

function refusal(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ENDED
    const known = error.code === undefined ? undefined : REFUSALS[error.code]
    if (known !== undefined) return known
  }
  return 'Something went wrong. Please try again.'
}
