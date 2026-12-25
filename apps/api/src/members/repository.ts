import type { Role, TreeSummary } from '@dendrogeny/domain'

/** A user's role in one tree. */
export interface Membership {
  treeId: string
  userId: string
  role: Role
}

/**
 * Where memberships are stored. Route handlers and middleware only see this interface;
 * AWS SDK code stays in the DynamoDB implementation.
 */
export interface MembershipRepository {
  /** The user's membership of the tree, or undefined when they aren't a member. */
  getMembership(treeId: string, userId: string): Promise<Membership | undefined>

  /** Every tree the user belongs to, with its name and their role, in no particular order. */
  listTreesForUser(userId: string): Promise<TreeSummary[]>

  /** Adds a membership. Fails if the user is already a member of the tree. */
  addMembership(membership: Membership): Promise<void>
}
