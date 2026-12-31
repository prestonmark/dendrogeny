/** Two people an editor has said aren't the same person, their IDs in order. */
export type DistinctPair = readonly [string, string]

/**
 * Pairs of people marked as not the same person (ADR 0014, #201), so they aren't suggested as
 * duplicates again. A mark doesn't change the tree version, and may outlive its people.
 */
export interface DistinctRepository {
  /** Every pair marked in the tree, in no particular order. */
  list(treeId: string): Promise<DistinctPair[]>
  /**
   * set, also when it was already, or person_missing when either isn't in the tree. Throws
   * TreeBusyError while a background job holds the tree, and TreeNotFoundError when it has gone.
   */
  add(treeId: string, pair: DistinctPair): Promise<'set' | 'person_missing'>
  /** For clones: stores marks in batches, without checking anything. Not atomic. */
  putMany(treeId: string, pairs: readonly DistinctPair[]): Promise<void>
}

/** The pair with its IDs in order, as it's stored and as matches give it. */
export function inOrder([a, b]: DistinctPair): DistinctPair {
  return a < b ? [a, b] : [b, a]
}
