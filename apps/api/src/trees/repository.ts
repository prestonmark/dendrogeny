import type { NewMembership } from '../members/repository.ts'

/** A tree's own details, from its META item. */
export interface Tree {
  treeId: string
  name: string
}

/** Where trees are stored. */
export interface TreeRepository {
  /** IDs of every tree in the environment. For scripts only: it reads the whole table. */
  listTreeIds(): Promise<string[]>

  /** The tree, or undefined when it doesn't exist. */
  getTree(treeId: string): Promise<Tree | undefined>

  /**
   * Creates a tree together with its first member, who must be its owner, so a tree never
   * exists without one. Fails if the tree already exists.
   */
  createTreeWithOwner(tree: Tree, owner: NewMembership): Promise<void>

  /**
   * Renames the tree, leaving its version alone (ADR 0012). Refused while an import or a clear
   * holds the tree, since those jobs write its META item too.
   */
  renameTree(treeId: string, name: string): Promise<RenameOutcome>
}

export type RenameOutcome = 'renamed' | 'no_tree' | 'import_running' | 'clear_running'
