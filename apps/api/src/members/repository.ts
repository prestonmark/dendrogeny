import type { Member, Role, TreeSummary } from '@dendrogeny/domain'

/** A user's role in one tree. */
export interface Membership {
  treeId: string
  userId: string
  role: Role
}

/** A membership being added, with what ADR 0012 keeps about it. */
export interface NewMembership extends Membership {
  /**
   * The address they were invited at, trimmed and lowercased as Cognito holds it. Adding a
   * membership with an email is an invitation, so it's dated.
   */
  email?: string
  /** The user who invited them, kept for the record and never shown. */
  invitedBy?: string
  /** For someone signed in as the membership is made, such as a tree's creator. */
  joined?: boolean
}

/** One of a person's memberships as the admin sees it (ADR 0012, #123). */
export interface UserMembership {
  treeId: string
  treeName: string
  role: Role
  /** Whether they've signed in since joining it. */
  joined: boolean
}

/** Who asks for a change made by someone other than the member: an owner, or the admin. */
export interface ChangeOptions {
  /**
   * The site's admin is asking (ADR 0012). They're no owner of the tree, so the check that the
   * asker still is one is left out; every other rule holds.
   */
  byAdmin?: boolean
}

/** The change would leave the tree with no owner (409 `last_owner`). */
export class LastOwnerError extends Error {
  override name = 'LastOwnerError'
}

/** The caller stopped being an owner of the tree while asking to change it (403). */
export class NoLongerOwnerError extends Error {
  override name = 'NoLongerOwnerError'
}

/** The person is a member of the tree already (409 `already_member`). */
export class AlreadyMemberError extends Error {
  override name = 'AlreadyMemberError'
}

/** The tree has sent its invitation emails for the day (429 `invitation_limit`). */
export class InvitationLimitError extends Error {
  override name = 'InvitationLimitError'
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

  /** Every membership the user has, with each tree's name, for the admin. */
  listMembershipsForUser(userId: string): Promise<UserMembership[]>

  /** Adds a membership. Fails if the user is already a member of the tree. */
  addMembership(membership: NewMembership): Promise<void>

  /** The tree's members, by email, then user ID for those without one. */
  listMembers(treeId: string): Promise<Member[]>

  /** One member as the tree's owners see them, or undefined when they aren't one. */
  getMember(treeId: string, userId: string): Promise<Member | undefined>

  /**
   * Adds an invited member and counts their email against the tree's daily limit, together, and
   * answers with them. Throws AlreadyMemberError or InvitationLimitError, changing nothing.
   * Records the invitation, by `invitedBy`, in the tree's history in the same write (#209).
   */
  inviteMember(membership: NewMembership, options?: ChangeOptions): Promise<Member>

  /** Counts an invitation sent again. Throws InvitationLimitError past the daily limit. */
  countInvitation(treeId: string): Promise<void>

  /** How many invitation emails the tree has sent today (UTC). */
  invitationsToday(treeId: string): Promise<number>

  /**
   * Gives a member another role, and answers with them; undefined when they aren't a member.
   * Throws LastOwnerError when the tree would have no owner left, and NoLongerOwnerError when
   * `by`, the owner asking, isn't one any more, unless the admin asks. A new role is recorded
   * in the tree's history in the same write (#209).
   */
  changeRole(
    treeId: string,
    userId: string,
    role: Role,
    by: string,
    options?: ChangeOptions,
  ): Promise<Member | undefined>

  /**
   * Removes a member, with their "This is me" link; false when they weren't one. Throws
   * LastOwnerError and NoLongerOwnerError as changeRole does. `by` is the owner removing
   * them, the member themselves when they leave, or the admin. Recorded in the tree's history
   * as a removal or as leaving, in the same write (#209).
   */
  removeMembership(
    treeId: string,
    userId: string,
    by: string,
    options?: ChangeOptions,
  ): Promise<boolean>

  /** Marks each of the user's memberships joined, the first time they sign in. */
  recordFirstSignIn(userId: string): Promise<void>
}
