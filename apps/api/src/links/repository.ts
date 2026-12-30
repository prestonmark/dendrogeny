import type { HistoryAuthor } from '../history/repository.ts'

/**
 * Where a tree's home person and each member's own person ("This is me") are stored
 * (ADR 0010): `homePersonId` on the tree's META item, `personId` on the member's item. Neither
 * changes the tree version, so the graph's ETag stays the same.
 *
 * Both throw TreeBusyError while an import or clear holds the tree, and TreeNotFoundError when
 * the tree has gone. Null clears the link.
 */
export interface PersonLinkRepository {
  /**
   * set, or person_missing when the tree has no such person. Records the change in the
   * tree's history in the same write (#209).
   */
  setHomePerson(treeId: string, personId: string | null, by: HistoryAuthor): Promise<LinkOutcome>
  /** set, person_missing, or not_member when the user has left the tree. */
  setOwnPerson(treeId: string, userId: string, personId: string | null): Promise<LinkOutcome>
}

export type LinkOutcome = 'set' | 'person_missing' | 'not_member'
