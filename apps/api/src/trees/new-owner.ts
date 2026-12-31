import { MAX_OWNED_TREES } from '@dendrogeny/domain'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { MembershipRepository, NewMembership } from '../members/repository.ts'

/**
 * Why someone may not make another tree, new or cloned (ADR 0011), as the API's error code: they
 * own none, or as many as anyone may.
 */
export async function newTreeRefusal(
  memberships: MembershipRepository,
  userId: string,
): Promise<'forbidden' | 'tree_limit' | undefined> {
  const owned = (await memberships.listTreesForUser(userId)).filter((tree) => tree.role === 'owner')
  if (owned.length === 0) return 'forbidden'
  return owned.length >= MAX_OWNED_TREES ? 'tree_limit' : undefined
}

/** The membership of whoever makes a tree, as its owner. */
export async function newOwner(
  accounts: AccountDirectory,
  treeId: string,
  userId: string,
): Promise<NewMembership> {
  // The owner's email goes on their member item (ADR 0012); the tree is made without it if
  // the lookup fails, and the backfill can fill it in.
  const email = await accounts.emailOf(userId).catch((error: unknown) => {
    const errorType = error instanceof Error ? error.name : 'unknown'
    console.warn(JSON.stringify({ level: 'warn', event: 'owner_email_not_found', errorType }))
    return undefined
  })
  return {
    treeId,
    userId,
    role: 'owner',
    ...(email !== undefined && { email }),
    // They're signed in as they create it.
    joined: true,
  }
}
