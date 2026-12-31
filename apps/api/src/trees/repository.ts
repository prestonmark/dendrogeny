import type { HistoryAuthor } from '../history/repository.ts'
import type { NewMembership } from '../members/repository.ts'
import type { BusyOutcome } from '../running-job.ts'

/** A tree's own details, from its META item. */
export interface Tree {
  treeId: string
  name: string
}

/** A tree as the admin's list shows it (ADR 0012): its META item's own details. */
export interface TreeInfo extends Tree {
  /** Left out for trees made before it was kept. */
  createdAt?: string
}

/** One page of the admin's list of trees, and the cursor for the next when there's more. */
export interface TreePage {
  trees: TreeInfo[]
  nextCursor?: string
}

/** Where trees are stored. */
export interface TreeRepository {
  /** IDs of every tree in the environment. For scripts only: it reads the whole table. */
  listTreeIds(): Promise<string[]>

  /** The tree, or undefined when it doesn't exist. */
  getTree(treeId: string): Promise<Tree | undefined>

  /** The tree with when it was made, or undefined when it doesn't exist. */
  getTreeInfo(treeId: string): Promise<TreeInfo | undefined>

  /**
   * One page of every tree, from the trees index rather than the table (ADR 0012). Throws
   * InvalidCursorError for a cursor it didn't give.
   */
  listTrees(options: { cursor?: string; limit: number }): Promise<TreePage>

  /**
   * Creates a tree together with its first member, who must be its owner, so a tree never
   * exists without one. Fails if the tree already exists.
   */
  createTreeWithOwner(tree: Tree, owner: NewMembership): Promise<void>

  /**
   * Renames the tree, leaving its version alone (ADR 0012). Refused while a background job
   * holds the tree, since jobs write its META item too. Records the rename, without the
   * name, in the tree's history in the same write (#209).
   */
  renameTree(treeId: string, name: string, by: HistoryAuthor): Promise<RenameOutcome>
}

export type RenameOutcome = 'renamed' | 'no_tree' | BusyOutcome
