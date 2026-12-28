import type { Role } from '@dendrogeny/domain'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import type { LocalTable } from './app.ts'

/** The local server's sample tree, and a made-up user for each role. */
export interface LocalTree {
  treeId: string
  name: string
  users: Record<Role, string>
}

export const LOCAL_TREE: LocalTree = {
  treeId: '00000000-0000-4000-8000-000000000001',
  name: 'Sample tree',
  users: { owner: 'local-owner', editor: 'local-editor', viewer: 'local-viewer' },
}

/**
 * The local site admin (ADR 0012), in no tree. The test sign-in makes them an admin when the
 * request carries `x-test-groups: admins`, as the end-to-end build's sign-in does for them.
 */
export const LOCAL_ADMIN = 'local-admin'

/** Made-up addresses for the local users' accounts, by user ID. */
export const LOCAL_EMAILS: Record<string, string> = {
  'local-owner': 'owner@example.com',
  'local-editor': 'editor@example.com',
  'local-viewer': 'viewer@example.com',
  [LOCAL_ADMIN]: 'admin@example.com',
}

/** Creates the sample tree and its members, skipping whatever already exists. */
export async function seedLocalTree(table: LocalTable): Promise<LocalTree> {
  const trees = createDynamoTreeRepository(table)
  const memberships = createDynamoMembershipRepository(table)
  const { treeId, name, users } = LOCAL_TREE

  if (!(await trees.getTree(treeId))) {
    await trees.createTreeWithOwner(
      { treeId, name },
      {
        treeId,
        userId: users.owner,
        role: 'owner',
        email: LOCAL_EMAILS[users.owner],
        joined: true,
      },
    )
  }
  for (const role of ['editor', 'viewer'] as const) {
    const userId = users[role]
    if (!(await memberships.getMembership(treeId, userId))) {
      await memberships.addMembership({ treeId, userId, role, email: LOCAL_EMAILS[userId] })
    }
  }
  return LOCAL_TREE
}
