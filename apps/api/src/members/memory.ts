import {
  leavesNoOwner,
  MAX_INVITATIONS_PER_DAY,
  type Member,
  type TreeSummary,
} from '@dendrogeny/domain'
import {
  AlreadyMemberError,
  InvitationLimitError,
  LastOwnerError,
  NoLongerOwnerError,
  type Membership,
  type MembershipRepository,
  type NewMembership,
} from './repository.ts'

export interface MemoryMembershipData {
  trees: { treeId: string; name: string }[]
  memberships: (Membership & { email?: string; invitedAt?: string; joinedAt?: string })[]
}

/** An in-memory repository for unit tests. */
export function createMemoryMembershipRepository(
  data: MemoryMembershipData = { trees: [], memberships: [] },
): MembershipRepository {
  const treeNames = new Map(data.trees.map((tree) => [tree.treeId, tree.name]))
  const find = (treeId: string, userId: string) =>
    data.memberships.find((candidate) => candidate.treeId === treeId && candidate.userId === userId)
  const toMember = ({
    userId,
    role,
    email,
    invitedAt,
    joinedAt,
  }: MemoryMembershipData['memberships'][number]): Member => ({
    userId,
    ...(email !== undefined && { email }),
    role,
    status: joinedAt === undefined ? 'invited' : 'joined',
    ...(invitedAt !== undefined && { invitedAt }),
    ...(joinedAt !== undefined && { joinedAt }),
  })

  /** Invitation emails per tree and UTC day. */
  const invitationCounts = new Map<string, number>()
  const today = (treeId: string) => `${treeId} ${new Date().toISOString().slice(0, 10)}`
  function count(treeId: string) {
    const key = today(treeId)
    const sent = invitationCounts.get(key) ?? 0
    if (sent >= MAX_INVITATIONS_PER_DAY) throw new InvitationLimitError()
    invitationCounts.set(key, sent + 1)
  }

  /** Checks a change as the DynamoDB repository does. */
  function check(
    treeId: string,
    userId: string,
    role: Membership['role'] | null,
    by: string,
    byAdmin: boolean,
  ) {
    const members = data.memberships.filter((membership) => membership.treeId === treeId)
    if (leavesNoOwner(members, { userId, role })) throw new LastOwnerError()
    if (!byAdmin && by !== userId && find(treeId, by)?.role !== 'owner') {
      throw new NoLongerOwnerError()
    }
  }

  return {
    getMembership(treeId, userId) {
      const membership = find(treeId, userId)
      return Promise.resolve(
        membership && {
          treeId: membership.treeId,
          userId: membership.userId,
          role: membership.role,
        },
      )
    },

    listTreesForUser(userId) {
      const trees = data.memberships.flatMap((membership): TreeSummary[] => {
        const name = treeNames.get(membership.treeId)
        if (membership.userId !== userId || name === undefined) return []
        return [{ treeId: membership.treeId, name, role: membership.role }]
      })
      return Promise.resolve(trees)
    },

    listMembershipsForUser(userId) {
      return Promise.resolve(
        data.memberships.flatMap((membership) => {
          const treeName = treeNames.get(membership.treeId)
          if (membership.userId !== userId || treeName === undefined) return []
          const { treeId, role, joinedAt } = membership
          return [{ treeId, treeName, role, joined: joinedAt !== undefined }]
        }),
      )
    },

    addMembership({ treeId, userId, role, email }: NewMembership) {
      if (find(treeId, userId)) return Promise.reject(new Error('Already a member of this tree'))
      data.memberships.push({ treeId, userId, role, ...(email !== undefined && { email }) })
      return Promise.resolve()
    },

    listMembers(treeId) {
      return Promise.resolve(
        data.memberships.filter((membership) => membership.treeId === treeId).map(toMember),
      )
    },

    getMember(treeId, userId) {
      const membership = find(treeId, userId)
      return Promise.resolve(membership && toMember(membership))
    },

    inviteMember({ treeId, userId, role, email }: NewMembership) {
      try {
        if (find(treeId, userId)) throw new AlreadyMemberError()
        count(treeId)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      const invitedAt = new Date().toISOString()
      const membership = {
        treeId,
        userId,
        role,
        ...(email !== undefined && { email, invitedAt }),
      }
      data.memberships.push(membership)
      return Promise.resolve(toMember(membership))
    },

    countInvitation(treeId) {
      try {
        count(treeId)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      return Promise.resolve()
    },

    invitationsToday(treeId) {
      return Promise.resolve(invitationCounts.get(today(treeId)) ?? 0)
    },

    changeRole(treeId, userId, role, by, options = {}) {
      const membership = find(treeId, userId)
      if (!membership) return Promise.resolve(undefined)
      try {
        check(treeId, userId, role, by, options.byAdmin === true)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      membership.role = role
      return Promise.resolve(toMember(membership))
    },

    removeMembership(treeId, userId, by, options = {}) {
      const membership = find(treeId, userId)
      if (!membership) return Promise.resolve(false)
      try {
        check(treeId, userId, null, by, options.byAdmin === true)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      data.memberships.splice(data.memberships.indexOf(membership), 1)
      return Promise.resolve(true)
    },

    recordFirstSignIn(userId) {
      const at = new Date().toISOString()
      for (const membership of data.memberships) {
        if (membership.userId === userId) membership.joinedAt ??= at
      }
      return Promise.resolve()
    },
  }
}
