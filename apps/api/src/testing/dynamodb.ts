import { randomUUID } from 'node:crypto'
import type { Role } from '@dendrogeny/domain'
import type { S3Client } from '@aws-sdk/client-s3'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'
import type { LocalTable } from '../local/app.ts'
import { localDynamoClient, readLocalConfig } from '../local/config.ts'
import { createTable, dropTable } from '../local/table.ts'
import { TEST_GROUPS_HEADER, TEST_USER_HEADER } from '../local/test-sign-in.ts'
import { createDynamoMembershipRepository } from '../members/dynamodb.ts'
import type { Tree } from '../trees/repository.ts'
import { createDynamoTreeRepository } from '../trees/dynamodb.ts'
import type { Caller, SignedInCaller } from './callers.ts'
import { asRole, s3AsRole, type TableRole } from './roles.ts'

/** A table of its own in DynamoDB Local, for one test file. */
export interface TestTable extends LocalTable {
  /** The table as one function's role reaches it, refusing what the role doesn't allow (#230). */
  asRole(role: TableRole): LocalTable
  /** The same for a client of the buckets (#234). */
  s3AsRole(client: S3Client, role: TableRole): S3Client
  drop(): Promise<void>
}

/**
 * Creates a fresh table with the real keys and index, at DYNAMODB_ENDPOINT or
 * http://localhost:8000. Call `drop` in afterAll. Ask for the `stream` only to read it with
 * openLocalStream, as it slows every write.
 */
export async function createTestTable({
  stream = false,
}: { stream?: boolean } = {}): Promise<TestTable> {
  const tableName = `test-${randomUUID()}`
  const config = readLocalConfig({
    DYNAMODB_ENDPOINT: process.env.DYNAMODB_ENDPOINT,
    TABLE_NAME: tableName,
  })
  const dynamo = localDynamoClient(config)
  await createTable(dynamo, tableName, { stream })
  const client = DynamoDBDocumentClient.from(dynamo)
  return {
    client,
    tableName,
    asRole: (role) => asRole({ client, tableName }, role),
    s3AsRole,
    async drop() {
      try {
        await dropTable(dynamo, tableName)
      } finally {
        dynamo.destroy()
      }
    },
  }
}

/** Two trees, and a user ID for every kind of caller that signs in. */
export interface TestWorld {
  /** The tree under test: owner, editor and viewer belong to it. */
  tree: Tree
  /** Another tree, owned by otherTreeMember. */
  otherTree: Tree
  users: Record<SignedInCaller, string>
  /** Made-up addresses, kept on each member item as an invitation would (ADR 0012). */
  emails: Record<SignedInCaller, string>
}

/** Creates the trees and memberships every route's access tests need, under fresh IDs. */
export async function seedWorld(table: LocalTable): Promise<TestWorld> {
  const trees = createDynamoTreeRepository(table)
  const memberships = createDynamoMembershipRepository(table)
  const users: Record<SignedInCaller, string> = {
    owner: randomUUID(),
    editor: randomUUID(),
    viewer: randomUUID(),
    nonMember: randomUUID(),
    otherTreeMember: randomUUID(),
    // In the admins group, and in no tree (ADR 0012).
    admin: randomUUID(),
  }
  const emails = Object.fromEntries(
    Object.entries(users).map(([caller, userId]) => [
      caller,
      `${caller.toLowerCase()}-${userId.slice(0, 8)}@example.com`,
    ]),
  ) as Record<SignedInCaller, string>
  const tree = { treeId: randomUUID(), name: 'Test tree' }
  const otherTree = { treeId: randomUUID(), name: 'Other tree' }

  const member = (caller: SignedInCaller, role: Role) => ({
    userId: users[caller],
    role,
    email: emails[caller],
  })
  await trees.createTreeWithOwner(tree, { treeId: tree.treeId, ...member('owner', 'owner') })
  await memberships.addMembership({ treeId: tree.treeId, ...member('editor', 'editor') })
  await memberships.addMembership({ treeId: tree.treeId, ...member('viewer', 'viewer') })
  await trees.createTreeWithOwner(otherTree, {
    treeId: otherTree.treeId,
    ...member('otherTreeMember', 'owner'),
  })
  return { tree, otherTree, users, emails }
}

/** Anything with Hono's `request`: an app built with the test sign-in. */
interface RequestTarget {
  request: (path: string, init?: RequestInit) => Response | Promise<Response>
}

/** Calls a route as one kind of caller, signed in through the test header. */
export async function callAs(
  app: RequestTarget,
  world: TestWorld,
  caller: Caller,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers)
  if (caller !== 'signedOut') headers.set(TEST_USER_HEADER, world.users[caller])
  if (caller === 'admin') headers.set(TEST_GROUPS_HEADER, 'admins')
  return app.request(path, { ...init, headers })
}
