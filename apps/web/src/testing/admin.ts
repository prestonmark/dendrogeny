import type {
  AccountDeletionPlan,
  AdminTree,
  AdminTreeDetail,
  AdminUser,
  ClearJob,
  Me,
  Member,
} from '@dendrogeny/domain'
import { ApiError, type Api } from '../api.ts'
import { fakeApi } from './fake-api.ts'

// For component tests only: a made-up site for the admin pages (#125). Made-up addresses.

export const ADMIN_ID = 'admin-1'
export const ADMIN_ME: Me = { userId: ADMIN_ID, trees: [], admin: true }

const CREATED = '2026-12-27T10:00:00.000Z'

/** Five accounts: an owner of two trees, an invited viewer, one with sign-in off, one with no email who is a tree's only member, and the admin. */
export function sampleUsers(): AdminUser[] {
  return [
    {
      userId: 'user-elm',
      email: 'elm@example.com',
      status: 'joined',
      createdAt: CREATED,
      memberships: [{ treeId: 'tree-b', treeName: 'Birch Family', role: 'owner' }],
    },
    {
      userId: 'user-ash',
      email: 'ash@example.com',
      status: 'joined',
      createdAt: CREATED,
      memberships: [
        { treeId: 'tree-a', treeName: 'Ash Family', role: 'owner' },
        { treeId: 'tree-b', treeName: 'Birch Family', role: 'viewer' },
      ],
    },
    {
      userId: 'user-birch',
      email: 'Birch@Example.com',
      status: 'invited',
      createdAt: CREATED,
      memberships: [{ treeId: 'tree-a', treeName: 'Ash Family', role: 'viewer' }],
    },
    {
      userId: 'user-cedar',
      email: 'cedar@example.com',
      status: 'sign_in_off',
      createdAt: CREATED,
      memberships: [],
    },
    {
      userId: 'user-dune',
      status: 'joined',
      memberships: [{ treeId: 'tree-c', treeName: 'Cedar Grove', role: 'owner' }],
    },
    { userId: ADMIN_ID, email: 'admin@example.com', status: 'joined', memberships: [] },
  ]
}

const member = (
  userId: string,
  email: string | undefined,
  role: Member['role'],
  status: Member['status'],
): Member => ({
  userId,
  ...(email !== undefined && { email }),
  role,
  status,
})

/** Three trees, listed in no particular order, as the API does. */
export function sampleTrees(): AdminTreeDetail[] {
  const trees: Omit<AdminTreeDetail, 'memberCount' | 'owners'>[] = [
    {
      treeId: 'tree-c',
      name: 'Cedar Grove',
      members: [member('user-dune', undefined, 'owner', 'joined')],
    },
    {
      treeId: 'tree-a',
      name: 'Ash Family',
      createdAt: CREATED,
      members: [
        member('user-ash', 'ash@example.com', 'owner', 'joined'),
        member('user-birch', 'Birch@Example.com', 'viewer', 'invited'),
      ],
    },
    {
      treeId: 'tree-b',
      name: 'Birch Family',
      createdAt: CREATED,
      members: [
        member('user-elm', 'elm@example.com', 'owner', 'joined'),
        member('user-ash', 'ash@example.com', 'viewer', 'joined'),
      ],
    },
  ]
  return trees.map(withCounts)
}

function withCounts(tree: Omit<AdminTreeDetail, 'memberCount' | 'owners'>): AdminTreeDetail {
  return {
    ...tree,
    memberCount: tree.members.length,
    owners: tree.members
      .filter((each) => each.role === 'owner')
      .map(({ userId, email }) => ({ userId, ...(email !== undefined && { email }) })),
  }
}

/** A tree as the list gives it, without its members. */
function summaryOf(tree: AdminTreeDetail): AdminTree {
  const summary: Partial<AdminTreeDetail> = structuredClone(tree)
  delete summary.members
  return summary as AdminTree
}

/** What deleting each account would do, as the API would say. */
function planFor(userId: string, trees: AdminTreeDetail[]): AccountDeletionPlan {
  const plan: AccountDeletionPlan = { treesToLeave: [], treesToDelete: [], lastOwnerOf: [] }
  for (const tree of trees) {
    const mine = tree.members.find((each) => each.userId === userId)
    if (!mine) continue
    const others = tree.members.filter((each) => each.userId !== userId)
    if (others.length === 0) plan.treesToDelete.push(tree.treeId)
    else if (mine.role === 'owner' && !others.some((each) => each.role === 'owner'))
      plan.lastOwnerOf.push(tree.treeId)
    else plan.treesToLeave.push(tree.treeId)
  }
  return plan
}

/** Pages of this size, so a list spans several. */
export const PAGE = 2

const notFound = () => Promise.reject(new ApiError(404, 'not found', 'not_found'))

const DONE: ClearJob = {
  id: 'deletion-1',
  state: 'done',
  startedAt: CREATED,
  finishedAt: CREATED,
  deleted: { people: 0, families: 0, sources: 0, rawRecords: 0, imports: 0 },
}

/**
 * The admin's API over the sample site, which changes as the calls ask. Lists come a page at
 * a time, with the cursor as the index of the page's first item.
 */
export function adminApi(overrides: Partial<Api> = {}) {
  const users = sampleUsers()
  const trees = sampleTrees()
  const findTree = (treeId: string) => trees.find((tree) => tree.treeId === treeId)
  const refresh = (tree: AdminTreeDetail) => Object.assign(tree, withCounts(tree))
  const page = <T>(items: T[], cursor: string | undefined) => {
    const start = cursor === undefined ? 0 : Number(cursor)
    const next = start + PAGE
    return {
      items: items.slice(start, next),
      ...(next < items.length && { nextCursor: String(next) }),
    }
  }
  const api = fakeApi({
    fetchMe: () => Promise.resolve(ADMIN_ME),
    fetchAdminUsers: (_token, cursor) => {
      const { items, ...rest } = page(users, cursor)
      return Promise.resolve({ users: structuredClone(items), ...rest })
    },
    fetchAdminUser: (_token, userId) => {
      const user = users.find((each) => each.userId === userId)
      return user ? Promise.resolve(structuredClone(user)) : notFound()
    },
    fetchAdminTrees: (_token, cursor) => {
      const { items, ...rest } = page(trees, cursor)
      return Promise.resolve({
        trees: items.map((tree) => summaryOf(tree)),
        ...rest,
      })
    },
    fetchAdminTree: (_token, treeId) => {
      const tree = findTree(treeId)
      return tree ? Promise.resolve(structuredClone(tree)) : notFound()
    },
    createAdminTree: (_token, { name, ownerEmail }) => {
      const tree = withCounts({
        treeId: `tree-${String(trees.length + 1)}`,
        name,
        createdAt: CREATED,
        members: [member(`user-${String(users.length + 1)}`, ownerEmail, 'owner', 'invited')],
      })
      trees.push(tree)
      return Promise.resolve(summaryOf(tree))
    },
    setSignIn: (_token, userId, enabled) => {
      const user = users.find((each) => each.userId === userId)
      if (!user) return notFound()
      user.status = enabled ? 'joined' : 'sign_in_off'
      return Promise.resolve(structuredClone(user))
    },
    fetchUserDeletion: (_token, userId) =>
      users.some((each) => each.userId === userId)
        ? Promise.resolve(planFor(userId, trees))
        : notFound(),
    deleteUser: (_token, userId) => {
      users.splice(
        users.findIndex((each) => each.userId === userId),
        1,
      )
      for (const tree of trees) {
        tree.members = tree.members.filter((each) => each.userId !== userId)
        refresh(tree)
      }
      return Promise.resolve()
    },
    startAdminTreeDeletion: (_token, treeId) => {
      const index = trees.findIndex((tree) => tree.treeId === treeId)
      if (index < 0) return notFound()
      trees.splice(index, 1)
      return Promise.resolve({ id: 'deletion-1', state: 'running', startedAt: CREATED })
    },
    fetchDeletion: () => Promise.resolve(DONE),
    inviteMember: (_token, treeId, { email, role }) => {
      const tree = findTree(treeId)
      if (!tree) return notFound()
      const added = member(`user-new-${String(tree.members.length)}`, email, role, 'invited')
      tree.members.push(added)
      refresh(tree)
      return Promise.resolve({ ...added })
    },
    resendInvitation: (_token, treeId, userId) => {
      const found = findTree(treeId)?.members.find((each) => each.userId === userId)
      return found ? Promise.resolve({ ...found }) : notFound()
    },
    changeRole: (_token, treeId, userId, role) => {
      const tree = findTree(treeId)
      const found = tree?.members.find((each) => each.userId === userId)
      if (!tree || !found) return notFound()
      found.role = role
      refresh(tree)
      return Promise.resolve({ ...found })
    },
    removeMember: (_token, treeId, userId) => {
      const tree = findTree(treeId)
      if (!tree) return notFound()
      tree.members = tree.members.filter((each) => each.userId !== userId)
      refresh(tree)
      return Promise.resolve()
    },
    ...overrides,
  })
  return { api, users, trees }
}
