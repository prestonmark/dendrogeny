import { z } from 'zod'
import type { Role } from './roles.ts'
import { MAX_OWNED_TREES, MAX_TREE_NAME_LENGTH } from './trees.ts'

/**
 * Deleting your own account (ADR 0012, #121). Every tree they're in is left, except that a tree
 * where they're the only member is deleted with the account, once they've typed its exact
 * name, and a tree where they're the only owner among other members stops it: someone else
 * must become an owner first.
 */

/** One tree the person is in, with all its members. */
export interface TreeMembers {
  treeId: string
  members: readonly { userId: string; role: Role }[]
}

/** `GET /api/me/deletion`: what deleting the account would do, as tree IDs. */
export const accountDeletionPlanSchema = z.object({
  treesToLeave: z.array(z.string()),
  treesToDelete: z.array(z.string()),
  lastOwnerOf: z.array(z.string()),
})

/**
 * `POST /api/me/deletion`: each tree to delete with its name exactly as typed. A sole owner
 * can only have owned so many trees, so there are at most MAX_OWNED_TREES.
 */
export const accountDeletionRequestSchema = z.strictObject({
  trees: z
    .array(
      z.strictObject({
        treeId: z.string().min(1),
        name: z.string().max(MAX_TREE_NAME_LENGTH),
      }),
    )
    .max(MAX_OWNED_TREES),
})

export type AccountDeletionPlan = z.infer<typeof accountDeletionPlanSchema>
export type AccountDeletionRequest = z.infer<typeof accountDeletionRequestSchema>

/** Sorts each of the person's trees into those they leave, those deleted, and those that stop it. */
export function planAccountDeletion(
  userId: string,
  trees: readonly TreeMembers[],
): AccountDeletionPlan {
  const plan: AccountDeletionPlan = { treesToLeave: [], treesToDelete: [], lastOwnerOf: [] }
  for (const { treeId, members } of trees) {
    const others = members.filter((member) => member.userId !== userId)
    const isOwner = members.some((member) => member.userId === userId && member.role === 'owner')
    if (others.length === 0) plan.treesToDelete.push(treeId)
    else if (isOwner && !others.some((member) => member.role === 'owner'))
      plan.lastOwnerOf.push(treeId)
    else plan.treesToLeave.push(treeId)
  }
  return plan
}
