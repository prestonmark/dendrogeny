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

/** Formatting characters that don't show, such as zero-width spaces. */
const INVISIBLE = /\p{Cf}/gu

/**
 * A link, `www.`, or something shaped like a domain: letters, digits or hyphens, a dot, then
 * two or more letters, with no space around the dot. "St. John" and "v2.0" don't match.
 */
const WEB_ADDRESS = /:\/\/|www\.|[\p{L}\p{N}-]\.\p{L}{2,}/iu

/**
 * Whether text holds a web address someone could be sent to (#144). A tree's name goes into
 * invitation emails from the site's own address, where mail clients turn addresses into links.
 * Wide dots and invisible characters are evened out first, so they can't hide one.
 */
function containsWebAddress(text: string): boolean {
  return WEB_ADDRESS.test(text.normalize('NFKC').replace(INVISIBLE, ''))
}

/** What's wrong with a tree's name, first problem first, for the forms to explain. */
export type TreeNameProblem = 'empty' | 'too_long' | 'web_address'

export function treeNameProblem(name: string): TreeNameProblem | undefined {
  const trimmed = name.trim()
  if (trimmed === '') return 'empty'
  if (trimmed.length > MAX_TREE_NAME_LENGTH) return 'too_long'
  if (containsWebAddress(trimmed)) return 'web_address'
  return undefined
}

/** A tree's name, trimmed: 1 to 100 characters, with no web address (#144). */
export const treeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TREE_NAME_LENGTH)
  .refine((name) => !containsWebAddress(name), { error: 'web_address' })

/** `POST /api/trees`. */
export const createTreeRequestSchema = z.strictObject({ name: treeNameSchema })

/** `PUT /api/trees/:treeId/name` (#120): the same rules as a new tree's name. */
export const renameTreeRequestSchema = createTreeRequestSchema

/** The answer to a rename: the tree and its new name. */
export const renamedTreeSchema = z.object({ treeId: z.string().min(1), name: z.string() })

/** `POST /api/trees/:treeId/deletions`: the tree's exact name confirms it, as for a clear. */
export const deleteTreeRequestSchema = clearTreeRequestSchema

export type CreateTreeRequest = z.infer<typeof createTreeRequestSchema>
export type DeleteTreeRequest = z.infer<typeof deleteTreeRequestSchema>
export type RenamedTree = z.infer<typeof renamedTreeSchema>
