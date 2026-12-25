import type { TreeSummary } from '@dendrogeny/domain'
import type { Membership, MembershipRepository } from './repository.ts'

export interface MemoryMembershipData {
  trees: { treeId: string; name: string }[]
  memberships: Membership[]
}

/** An in-memory repository for tests and, later, the local development server. */
export function createMemoryMembershipRepository(
  data: MemoryMembershipData = { trees: [], memberships: [] },
): MembershipRepository {
  const treeNames = new Map(data.trees.map((tree) => [tree.treeId, tree.name]))

  return {
    getMembership(treeId, userId) {
      const membership = data.memberships.find(
        (candidate) => candidate.treeId === treeId && candidate.userId === userId,
      )
      return Promise.resolve(membership && { ...membership })
    },

    listTreesForUser(userId) {
      const trees = data.memberships.flatMap((membership): TreeSummary[] => {
        const name = treeNames.get(membership.treeId)
        if (membership.userId !== userId || name === undefined) return []
        return [{ treeId: membership.treeId, name, role: membership.role }]
      })
      return Promise.resolve(trees)
    },

    addMembership(membership) {
      const exists = data.memberships.some(
        (candidate) =>
          candidate.treeId === membership.treeId && candidate.userId === membership.userId,
      )
      if (exists) return Promise.reject(new Error('Already a member of this tree'))
      data.memberships.push({ ...membership })
      return Promise.resolve()
    },
  }
}
