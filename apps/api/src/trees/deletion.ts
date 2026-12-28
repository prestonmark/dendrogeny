import { randomUUID } from 'node:crypto'
import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'

export interface TreeDeletionOptions {
  clears: ClearRepository
  starter: ClearStarter
  now: () => Date
}

/** Why a deletion couldn't start, as the API's error code. */
export type TreeDeletionRefusal = 'not_found' | 'import_in_progress' | 'clear_in_progress'

/**
 * Starts deleting a tree (#109, ADR 0011): stores a running clear job that deletes the tree
 * once it has emptied it, holding the tree meanwhile, and starts the clear function. Answers
 * with the job's ID, or why it couldn't start. `by` is who asked: an owner, someone deleting
 * their account, or the admin; they can follow the job after the tree has gone.
 */
export async function startTreeDeletion(
  { clears, starter, now }: TreeDeletionOptions,
  treeId: string,
  by: string,
): Promise<{ deletionId: string } | { refused: TreeDeletionRefusal }> {
  const deletionId = randomUUID()
  const outcome = await clears.start({
    treeId,
    id: deletionId,
    createdBy: by,
    startedAt: now(),
    deletesTree: true,
  })
  if (outcome === 'no_tree') return { refused: 'not_found' }
  if (outcome === 'import_running') return { refused: 'import_in_progress' }
  if (outcome === 'clear_running') return { refused: 'clear_in_progress' }

  // IDs only: never the tree's name (CLAUDE.md).
  console.info(
    JSON.stringify({
      level: 'info',
      event: 'tree_deletion_started',
      treeId,
      clearId: deletionId,
      by,
    }),
  )
  try {
    await starter.start({ treeId, clearId: deletionId })
  } catch (error) {
    // Nothing will run the job: fail it, so the tree isn't held for five minutes.
    await clears.fail(treeId, deletionId, 'internal_error', now())
    throw error
  }
  return { deletionId }
}
