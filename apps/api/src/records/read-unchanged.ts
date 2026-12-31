import type { RecordRepository, TreeState } from './repository.ts'

/** Tries at reading a tree that keeps changing. */
const MAX_READ_ATTEMPTS = 3

/** The tree changed through every try at reading it, or has gone. */
export class TreeChangedError extends Error {
  override name = 'TreeChangedError'
}

/**
 * Reads a tree's records without holding it: its state, the records, then its state again. They
 * are good only if the version stayed the same and no job held the tree at either end, as
 * imports and clears change records without moving the version until they finish. Throws
 * TreeChangedError after three tries (ADR 0014).
 */
export async function readUnchanged<T>(
  records: RecordRepository,
  treeId: string,
  read: () => Promise<T>,
): Promise<{ state: TreeState; data: T }> {
  for (let attempt = 1; attempt <= MAX_READ_ATTEMPTS; attempt += 1) {
    const before = await records.getTreeState(treeId)
    if (!before || before.busy) break
    const data = await read()
    const state = await records.getTreeState(treeId)
    if (state && !state.busy && state.version === before.version) return { state, data }
  }
  throw new TreeChangedError('The tree changed while it was read')
}
