import { z } from 'zod'
import { clearTreeRequestSchema } from './clear.ts'

/**
 * Creating and deleting trees (#109, ADR 0011). Anyone who owns a tree may create another,
 * becoming its owner, up to MAX_OWNED_TREES. An owner deletes a tree by confirming its exact
 * name, unless it's the only tree they own.
 */

/** The longest a tree's name may be. */
export const MAX_TREE_NAME_LENGTH = 100

/** The most trees one person may own. */
export const MAX_OWNED_TREES = 20

/** `POST /api/trees`. */
export const createTreeRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(MAX_TREE_NAME_LENGTH),
})

/** `PUT /api/trees/:treeId/name` (#120): the same rules as a new tree's name. */
export const renameTreeRequestSchema = createTreeRequestSchema

/** The answer to a rename: the tree and its new name. */
export const renamedTreeSchema = z.object({ treeId: z.string().min(1), name: z.string() })

/** `POST /api/trees/:treeId/deletions`: the tree's exact name confirms it, as for a clear. */
export const deleteTreeRequestSchema = clearTreeRequestSchema

export type CreateTreeRequest = z.infer<typeof createTreeRequestSchema>
export type DeleteTreeRequest = z.infer<typeof deleteTreeRequestSchema>
export type RenamedTree = z.infer<typeof renamedTreeSchema>
