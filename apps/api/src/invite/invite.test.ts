import type { Role } from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import type { Membership, NewMembership } from '../members/repository.ts'
import type { Tree } from '../trees/repository.ts'
import type { InviteOptions } from './args.ts'
import { InviteError, runInvite, type InviteDependencies, type UserAccount } from './invite.ts'

const EMAIL = 'person@example.com'
const NEW_TREE_ID = 'new-tree-id'
const POOL_ID = 'pool-1'

interface World {
  trees?: Tree[]
  users?: (UserAccount & { email: string })[]
  memberships?: Membership[]
  answer?: string
}

/** Fake dependencies that record every call, in order, in `calls`. */
function fakes(world: World = {}) {
  const trees = [...(world.trees ?? [])]
  const users = [...(world.users ?? [])]
  const memberships = [...(world.memberships ?? [])]
  const calls: string[] = []
  const output: string[] = []

  const deps: InviteDependencies = {
    users: {
      findUserPoolId: vi.fn((name: string) => {
        calls.push(`findUserPoolId ${name}`)
        return Promise.resolve(POOL_ID)
      }),
      findUser: vi.fn((poolId: string, email: string) => {
        calls.push(`findUser ${email}`)
        const user = users.find((candidate) => candidate.email === email)
        return Promise.resolve(user && { userId: user.userId, status: user.status })
      }),
      createUser: vi.fn((poolId: string, email: string) => {
        calls.push(`createUser ${email}`)
        const user = { email, userId: 'new-user-id', status: 'CONFIRMED' }
        users.push(user)
        return Promise.resolve({ userId: user.userId, status: user.status })
      }),
    },
    trees: {
      renameTree: vi.fn(() => Promise.reject(new Error('not used'))),
      getTreeInfo: vi.fn(() => Promise.reject(new Error('not used'))),
      listTrees: vi.fn(() => Promise.reject(new Error('not used'))),
      listTreeIds: vi.fn(() => {
        calls.push('listTreeIds')
        return Promise.resolve(trees.map((tree) => tree.treeId))
      }),
      getTree: vi.fn((treeId: string) => {
        calls.push(`getTree ${treeId}`)
        return Promise.resolve(trees.find((tree) => tree.treeId === treeId))
      }),
      createTreeWithOwner: vi.fn((tree: Tree, owner: NewMembership) => {
        calls.push(
          `createTreeWithOwner ${tree.treeId} ${owner.userId} ${owner.role} ${owner.email ?? '-'}`,
        )
        trees.push(tree)
        memberships.push(owner)
        return Promise.resolve()
      }),
    },
    memberships: {
      getMembership: vi.fn((treeId: string, userId: string) => {
        calls.push(`getMembership ${treeId} ${userId}`)
        return Promise.resolve(memberships.find((m) => m.treeId === treeId && m.userId === userId))
      }),
      listTreesForUser: vi.fn(() => Promise.reject(new Error('not used'))),
      listMembershipsForUser: vi.fn(() => Promise.reject(new Error('not used'))),
      listMembers: vi.fn(() => Promise.reject(new Error('not used'))),
      changeRole: vi.fn(() => Promise.reject(new Error('not used'))),
      removeMembership: vi.fn(() => Promise.reject(new Error('not used'))),
      recordFirstSignIn: vi.fn(() => Promise.reject(new Error('not used'))),
      getMember: vi.fn(() => Promise.reject(new Error('not used'))),
      inviteMember: vi.fn(() => Promise.reject(new Error('not used'))),
      countInvitation: vi.fn(() => Promise.reject(new Error('not used'))),
      invitationsToday: vi.fn(() => Promise.reject(new Error('not used'))),
      addMembership: vi.fn((membership: NewMembership) => {
        calls.push(
          `addMembership ${membership.treeId} ${membership.userId} ${membership.role} ${membership.email ?? '-'}`,
        )
        memberships.push(membership)
        return Promise.resolve()
      }),
    },
    confirm: vi.fn((question: string) => {
      calls.push('confirm')
      output.push(question)
      return Promise.resolve(world.answer ?? '')
    }),
    print: (line: string) => {
      output.push(line)
    },
    newTreeId: () => NEW_TREE_ID,
  }

  return { deps, calls, output, trees, memberships }
}

function options(overrides: Partial<InviteOptions> = {}): InviteOptions {
  return { env: 'dev', email: EMAIL, role: 'owner', ...overrides }
}

/** Calls that change something, as opposed to lookups. */
function writes(calls: string[]) {
  return calls.filter((call) => /^(create|add)/.test(call))
}

const EXISTING_TREE: Tree = { treeId: 'tree-1', name: 'Existing Family Name' }

describe('runInvite in an empty environment', () => {
  it('creates the user, then the tree together with its owner', async () => {
    const { deps, calls, trees, memberships } = fakes()
    await runInvite(options({ treeName: 'Test Tree 1' }), deps)

    expect(writes(calls)).toEqual([
      `createUser ${EMAIL}`,
      `createTreeWithOwner ${NEW_TREE_ID} new-user-id owner ${EMAIL}`,
    ])
    expect(calls[0]).toBe('findUserPoolId dendrogeny-dev-users')
    expect(trees).toEqual([{ treeId: NEW_TREE_ID, name: 'Test Tree 1' }])
    expect(memberships).toEqual([
      { treeId: NEW_TREE_ID, userId: 'new-user-id', role: 'owner', email: EMAIL },
    ])
  })

  it('needs a tree name, and changes nothing without one', async () => {
    const { deps, calls } = fakes()
    await expect(runInvite(options(), deps)).rejects.toThrow(/--name/)
    expect(writes(calls)).toEqual([])
  })

  it("needs the new tree's first member to be its owner", async () => {
    const { deps, calls } = fakes()
    const run = runInvite(options({ role: 'editor', treeName: 'Test Tree 1' }), deps)
    await expect(run).rejects.toThrow(/owner/)
    expect(writes(calls)).toEqual([])
  })
})

describe('runInvite choosing a tree', () => {
  it('uses the only tree when none is named', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE] })
    await runInvite(options({ role: 'viewer' }), deps)
    expect(writes(calls)).toEqual([
      `createUser ${EMAIL}`,
      'addMembership tree-1 new-user-id viewer person@example.com',
    ])
  })

  it('needs --tree when there are several trees, and lists only their IDs', async () => {
    const { deps, calls } = fakes({
      trees: [EXISTING_TREE, { treeId: 'tree-2', name: 'Another Family Name' }],
    })
    const run = runInvite(options(), deps)
    await expect(run).rejects.toThrow(InviteError)
    await expect(runInvite(options(), deps)).rejects.toThrow(/tree-1.*tree-2/s)
    await expect(runInvite(options(), deps)).rejects.not.toThrow(/Family Name/)
    expect(writes(calls)).toEqual([])
  })

  it('uses the named tree', async () => {
    const { deps, calls } = fakes({
      trees: [EXISTING_TREE, { treeId: 'tree-2', name: 'Another Family Name' }],
    })
    await runInvite(options({ role: 'editor', treeId: 'tree-2' }), deps)
    expect(writes(calls)).toEqual([
      `createUser ${EMAIL}`,
      'addMembership tree-2 new-user-id editor person@example.com',
    ])
  })

  it('refuses a named tree that does not exist, changing nothing', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE] })
    await expect(runInvite(options({ treeId: 'missing' }), deps)).rejects.toThrow(/missing/)
    expect(writes(calls)).toEqual([])
  })
})

describe('runInvite for someone already known', () => {
  const existingUser = { email: EMAIL, userId: 'user-9', status: 'CONFIRMED' }

  it('reuses an existing Cognito user', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE], users: [existingUser] })
    await runInvite(options({ role: 'viewer' }), deps)
    expect(writes(calls)).toEqual(['addMembership tree-1 user-9 viewer person@example.com'])
  })

  it('changes nothing when run again with the same role', async () => {
    const { deps, calls, output } = fakes({ trees: [EXISTING_TREE] })
    await runInvite(options({ role: 'viewer' }), deps)
    calls.length = 0
    await runInvite(options({ role: 'viewer' }), deps)
    expect(writes(calls)).toEqual([])
    expect(output.join('\n')).toMatch(/already a member/i)
  })

  it.each<[Role, Role]>([
    ['viewer', 'editor'],
    ['owner', 'viewer'],
  ])('refuses to change a %s to %s', async (current, requested) => {
    const { deps, calls } = fakes({
      trees: [EXISTING_TREE],
      users: [existingUser],
      memberships: [{ treeId: 'tree-1', userId: 'user-9', role: current }],
    })
    await expect(runInvite(options({ role: requested }), deps)).rejects.toThrow(current)
    expect(writes(calls)).toEqual([])
  })
})

describe('runInvite for prod', () => {
  it('touches nothing unless "prod" is typed', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE], answer: 'yes' })
    await expect(runInvite(options({ env: 'prod', role: 'viewer' }), deps)).rejects.toThrow(
      /nothing was changed/i,
    )
    expect(calls).toEqual(['confirm'])
  })

  it('goes ahead in prod once "prod" is typed, before any lookup', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE], answer: ' prod ' })
    await runInvite(options({ env: 'prod', role: 'viewer' }), deps)
    expect(calls[0]).toBe('confirm')
    expect(calls[1]).toBe('findUserPoolId dendrogeny-prod-users')
    expect(writes(calls)).toEqual([
      `createUser ${EMAIL}`,
      'addMembership tree-1 new-user-id viewer person@example.com',
    ])
  })

  it('does not ask for confirmation in dev', async () => {
    const { deps, calls } = fakes({ trees: [EXISTING_TREE] })
    await runInvite(options({ role: 'viewer' }), deps)
    expect(calls).not.toContain('confirm')
  })
})

describe('runInvite output', () => {
  it('prints no personal data beyond the email address passed in', async () => {
    const { deps, output } = fakes({
      trees: [EXISTING_TREE, { treeId: 'tree-2', name: 'Another Family Name' }],
      users: [
        { email: EMAIL, userId: 'user-9', status: 'CONFIRMED' },
        { email: 'someone-else@example.com', userId: 'user-8', status: 'CONFIRMED' },
      ],
    })
    await runInvite(options({ env: 'prod', role: 'viewer', treeId: 'tree-2' }), {
      ...deps,
      confirm: () => Promise.resolve('prod'),
    })
    await runInvite(options({ role: 'viewer', treeId: 'tree-2' }), deps)

    const printed = output.join('\n')
    expect(printed).toContain(EMAIL)
    for (const value of ['Existing Family Name', 'Another Family Name', 'someone-else']) {
      expect(printed).not.toContain(value)
    }
  })
})
