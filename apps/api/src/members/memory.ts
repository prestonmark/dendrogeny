import { leavesNoOwner, type Member, type TreeSummary } from '@dendrogeny/domain'
import {
  LastOwnerError,
  NoLongerOwnerError,
  type Membership,
  type MembershipRepository,
  type NewMembership,
} from './repository.ts'

export interface MemoryMembershipData {
  trees: { treeId: string; name: string }[]
  memberships: (Membership & { email?: string; joinedAt?: string })[]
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
    joinedAt,
  }: MemoryMembershipData['memberships'][number]): Member => ({
    userId,
    ...(email !== undefined && { email }),
    role,
    status: joinedAt === undefined ? 'invited' : 'joined',
    ...(joinedAt !== undefined && { joinedAt }),
  })

  /** Checks a change as the DynamoDB repository does. */
  function check(treeId: string, userId: string, role: Membership['role'] | null, by: string) {
    const members = data.memberships.filter((membership) => membership.treeId === treeId)
    if (leavesNoOwner(members, { userId, role })) throw new LastOwnerError()
    if (by !== userId && find(treeId, by)?.role !== 'owner') throw new NoLongerOwnerError()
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

    changeRole(treeId, userId, role, by) {
      const membership = find(treeId, userId)
      if (!membership) return Promise.resolve(undefined)
      try {
        check(treeId, userId, role, by)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      membership.role = role
      return Promise.resolve(toMember(membership))
    },

    removeMembership(treeId, userId, by) {
      const membership = find(treeId, userId)
      if (!membership) return Promise.resolve(false)
      try {
        check(treeId, userId, null, by)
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
