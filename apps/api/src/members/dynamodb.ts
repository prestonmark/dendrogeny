import {
  leavesNoOwner,
  MAX_INVITATIONS_PER_DAY,
  roleSchema,
  type Member,
  type Role,
  type TreeSummary,
} from '@dendrogeny/domain'
import {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type BatchGetCommandOutput,
  type GetCommandOutput,
  type PutCommandOutput,
  type QueryCommandOutput,
  type TransactWriteCommandInput,
  type TransactWriteCommandOutput,
  type UpdateCommandOutput,
} from '@aws-sdk/lib-dynamodb'
import { z } from 'zod'
import { entryPut } from '../history/dynamodb.ts'
import { summaryEntry } from '../history/summary.ts'
import type { HistorySummary } from '../history/repository.ts'
import {
  AlreadyMemberError,
  InvitationLimitError,
  LastOwnerError,
  NoLongerOwnerError,
  type ChangeOptions,
  type MembershipRepository,
  type NewMembership,
} from './repository.ts'

/*
 * Items in the main table (ADR 0002):
 *
 *   Member  PK TREE#<treeId>  SK MEMBER#<userId>  GSI1PK USER#<userId>  GSI1SK TREE#<treeId>
 *           treeId, userId, role, createdAt, personId?, email?, invitedAt?, invitedBy?,
 *           joinedAt? (ADR 0012)
 *   Tree    PK TREE#<treeId>  SK META              GSI1PK TREES          GSI1SK TREE#<treeId>
 *           treeId, name, version, createdAt, homePersonId?
 *   Invitations sent on one UTC day, for the daily limit (ADR 0012):
 *           PK TREE#<treeId>  SK INVITES#<YYYY-MM-DD>
 *           count, ttl (two days after the first, in epoch seconds)
 */

/** The subset of DynamoDBDocumentClient this repository uses, so tests can fake it. */
export interface DocumentClient {
  send(command: GetCommand): Promise<GetCommandOutput>
  send(command: QueryCommand): Promise<QueryCommandOutput>
  send(command: BatchGetCommand): Promise<BatchGetCommandOutput>
  send(command: PutCommand): Promise<PutCommandOutput>
  send(command: UpdateCommand): Promise<UpdateCommandOutput>
  send(command: TransactWriteCommand): Promise<TransactWriteCommandOutput>
}

export interface DynamoMembershipOptions {
  client: DocumentClient
  tableName: string
  /** Pause before retrying unprocessed keys; tests pass one that returns at once. */
  wait?: (attempt: number) => Promise<void>
  /** The current time, for createdAt; tests pass a fixed one. */
  now?: () => Date
}

const BATCH_GET_LIMIT = 100
const MAX_BATCH_ATTEMPTS = 5

/** Attempts at a role change or removal that lost a race with another change to the tree. */
const MAX_CHANGE_ATTEMPTS = 5

const memberItemSchema = z.object({
  treeId: z.string().min(1),
  userId: z.string().min(1),
  role: roleSchema,
  personId: z.string().optional(),
  email: z.string().optional(),
  invitedAt: z.string().optional(),
  joinedAt: z.string().optional(),
})

const treeMetaSchema = z.object({
  treeId: z.string().min(1),
  name: z.string(),
  homePersonId: z.string().optional(),
})

type TreeMeta = z.infer<typeof treeMetaSchema>
type MemberItem = z.infer<typeof memberItemSchema>

type Key = Record<string, unknown>

/** The stored form of a membership. The tree repository writes it too, for a tree's owner. */
export function memberItem(membership: NewMembership, createdAt: Date) {
  const { treeId, userId, role, email, invitedBy, joined } = membership
  const at = createdAt.toISOString()
  return {
    PK: `TREE#${treeId}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`,
    GSI1SK: `TREE#${treeId}`,
    treeId,
    userId,
    role,
    createdAt: at,
    ...(email !== undefined && { email }),
    // An email names who was invited; a tree's creator joins without being invited.
    ...(email !== undefined && joined !== true && { invitedAt: at }),
    ...(invitedBy !== undefined && { invitedBy }),
    ...(joined === true && { joinedAt: at }),
  }
}

/** A stored member as the tree's owners see them. */
function toMember(item: MemberItem): Member {
  const { userId, role, email, invitedAt, joinedAt } = item
  return {
    userId,
    ...(email !== undefined && { email }),
    role,
    status: joinedAt === undefined ? 'invited' : 'joined',
    ...(invitedAt !== undefined && { invitedAt }),
    ...(joinedAt !== undefined && { joinedAt }),
  }
}

/** Members by email, then user ID for those without one. */
function byEmail(a: Member, b: Member): number {
  if (a.email !== b.email) {
    if (a.email === undefined) return 1
    if (b.email === undefined) return -1
    return a.email < b.email ? -1 : 1
  }
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0
}

const isCancelled = (error: unknown) =>
  error instanceof Error && error.name === 'TransactionCanceledException'

const isConditionFailure = (error: unknown) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException'

/** Which items of a cancelled transaction failed their condition, by position. */
function failedConditions(error: unknown): boolean[] {
  const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons
  return (reasons ?? []).map((reason) => reason.Code === 'ConditionalCheckFailed')
}

/** How long a day's invitation count is kept: long enough to outlast the day anywhere. */
const INVITATION_COUNT_SECONDS = 2 * 24 * 60 * 60

/** Exponential backoff with jitter, as DynamoDB recommends for unprocessed keys. */
function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * 50 * 2 ** attempt
  return new Promise((resolve) => setTimeout(resolve, delay))
}

export function createDynamoMembershipRepository({
  client,
  tableName,
  wait = backoff,
  now = () => new Date(),
}: DynamoMembershipOptions): MembershipRepository {
  async function queryMemberships(userId: string): Promise<MemberItem[]> {
    const memberships: MemberItem[] = []
    let startKey: Key | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :user AND begins_with(GSI1SK, :tree)',
          ExpressionAttributeValues: { ':user': `USER#${userId}`, ':tree': 'TREE#' },
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) memberships.push(memberItemSchema.parse(item))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return memberships
  }

  /** Reads tree META items in batches, retrying keys DynamoDB didn't get to. */
  async function readTrees(treeIds: string[]): Promise<Map<string, TreeMeta>> {
    const trees = new Map<string, TreeMeta>()
    for (let start = 0; start < treeIds.length; start += BATCH_GET_LIMIT) {
      let keys: Key[] = treeIds
        .slice(start, start + BATCH_GET_LIMIT)
        .map((treeId) => ({ PK: `TREE#${treeId}`, SK: 'META' }))

      for (let attempt = 1; keys.length > 0; attempt += 1) {
        if (attempt > MAX_BATCH_ATTEMPTS) {
          throw new Error(`Tree names still unprocessed after ${String(MAX_BATCH_ATTEMPTS)} tries`)
        }
        if (attempt > 1) await wait(attempt - 1)
        const result = await client.send(
          new BatchGetCommand({
            RequestItems: {
              [tableName]: {
                Keys: keys,
                ProjectionExpression: 'treeId, #name, homePersonId',
                ExpressionAttributeNames: { '#name': 'name' },
              },
            },
          }),
        )
        for (const item of result.Responses?.[tableName] ?? []) {
          const tree = treeMetaSchema.parse(item)
          trees.set(tree.treeId, tree)
        }
        keys = result.UnprocessedKeys?.[tableName]?.Keys ?? []
      }
    }
    return trees
  }

  return {
    async getMembership(treeId, userId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: `TREE#${treeId}`, SK: `MEMBER#${userId}` },
        }),
      )
      if (!result.Item) return undefined
      const { treeId: tree, userId: user, role } = memberItemSchema.parse(result.Item)
      return { treeId: tree, userId: user, role }
    },

    async listTreesForUser(userId) {
      const memberships = await queryMemberships(userId)
      if (memberships.length === 0) return []
      const trees = await readTrees(memberships.map((membership) => membership.treeId))
      // A membership whose tree has gone is left out rather than shown without a name.
      return memberships.flatMap((membership): TreeSummary[] => {
        const tree = trees.get(membership.treeId)
        if (tree === undefined) return []
        const { homePersonId } = tree
        const { personId } = membership
        return [
          {
            treeId: membership.treeId,
            name: tree.name,
            role: membership.role,
            ...(homePersonId !== undefined && { homePersonId }),
            ...(personId !== undefined && { personId }),
          },
        ]
      })
    },

    async listMembershipsForUser(userId) {
      const memberships = await queryMemberships(userId)
      if (memberships.length === 0) return []
      const trees = await readTrees(memberships.map((membership) => membership.treeId))
      // A membership whose tree has gone is left out, as in listTreesForUser.
      return memberships.flatMap(({ treeId, role, joinedAt }) => {
        const tree = trees.get(treeId)
        return tree === undefined
          ? []
          : [{ treeId, treeName: tree.name, role, joined: joinedAt !== undefined }]
      })
    },

    async addMembership(membership) {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: memberItem(membership, now()),
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      )
    },

    async listMembers(treeId) {
      return (await queryTreeMembers(treeId)).map(toMember).sort(byEmail)
    },

    async getMember(treeId, userId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: `TREE#${treeId}`, SK: `MEMBER#${userId}` },
          ConsistentRead: true,
        }),
      )
      return result.Item && toMember(memberItemSchema.parse(result.Item))
    },

    async inviteMember(membership, { byAdmin = false } = {}) {
      const at = now()
      const item = memberItem(membership, at)
      const { treeId, userId, role, invitedBy } = membership
      const entry =
        invitedBy === undefined
          ? undefined
          : summaryEntry(
              { userId: invitedBy, admin: byAdmin },
              { kind: 'member_invited', memberId: userId, role },
              at,
            )
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: item,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              { Update: countUpdate(treeId, at) },
              ...(entry ? [entryPut(tableName, treeId, entry)] : []),
            ],
          }),
        )
      } catch (error) {
        if (!isCancelled(error)) throw error
        const [memberExists, limitReached] = failedConditions(error)
        if (memberExists) throw new AlreadyMemberError()
        if (limitReached) throw new InvitationLimitError()
        throw error
      }
      return toMember(memberItemSchema.parse(item))
    },

    async countInvitation(treeId) {
      try {
        await client.send(new UpdateCommand(countUpdate(treeId, now())))
      } catch (error) {
        if (isConditionFailure(error)) throw new InvitationLimitError()
        throw error
      }
    },

    async invitationsToday(treeId) {
      const result = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: countKey(treeId, now()),
          ConsistentRead: true,
        }),
      )
      return z.object({ count: z.number() }).safeParse(result.Item).data?.count ?? 0
    },

    async changeRole(treeId, userId, role, by, options = {}) {
      const target = await changeMembership(treeId, userId, role, by, options, (key, current) => ({
        Update: {
          TableName: tableName,
          Key: key,
          UpdateExpression: 'SET #role = :role',
          ConditionExpression: '#role = :current',
          ExpressionAttributeNames: { '#role': 'role' },
          ExpressionAttributeValues: { ':role': role, ':current': current },
        },
      }))
      return target && toMember({ ...target, role })
    },

    async removeMembership(treeId, userId, by, options = {}) {
      const target = await changeMembership(treeId, userId, null, by, options, (key, current) => ({
        Delete: {
          TableName: tableName,
          Key: key,
          ConditionExpression: '#role = :current',
          ExpressionAttributeNames: { '#role': 'role' },
          ExpressionAttributeValues: { ':current': current },
        },
      }))
      return target !== undefined
    },

    async recordFirstSignIn(userId) {
      const unjoined = (await queryMemberships(userId)).filter((item) => !item.joinedAt)
      const joinedAt = now().toISOString()
      await Promise.all(
        unjoined.map(async ({ treeId }) => {
          try {
            await client.send(
              new UpdateCommand({
                TableName: tableName,
                Key: { PK: `TREE#${treeId}`, SK: `MEMBER#${userId}` },
                UpdateExpression: 'SET joinedAt = :joinedAt',
                ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(joinedAt)',
                ExpressionAttributeValues: { ':joinedAt': joinedAt },
              }),
            )
          } catch (error) {
            // Recorded already, by another request, or the membership has just gone.
            if (!isConditionFailure(error)) throw error
          }
        }),
      )
    },
  }

  /** The item counting a tree's invitation emails on the UTC day of `at`. */
  function countKey(treeId: string, at: Date): Key {
    return { PK: `TREE#${treeId}`, SK: `INVITES#${at.toISOString().slice(0, 10)}` }
  }

  /** Adds one to the day's count, unless the limit is reached, expiring two days on. */
  function countUpdate(treeId: string, at: Date) {
    return {
      TableName: tableName,
      Key: countKey(treeId, at),
      UpdateExpression: 'ADD #count :one SET #ttl = if_not_exists(#ttl, :ttl)',
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :max',
      ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':one': 1,
        ':max': MAX_INVITATIONS_PER_DAY,
        ':ttl': Math.floor(at.getTime() / 1000) + INVITATION_COUNT_SECONDS,
      },
    }
  }

  /** Every member item of a tree, read consistently. */
  async function queryTreeMembers(treeId: string): Promise<MemberItem[]> {
    const items: MemberItem[] = []
    let startKey: Key | undefined
    do {
      const page = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :tree AND begins_with(SK, :member)',
          ExpressionAttributeValues: { ':tree': `TREE#${treeId}`, ':member': 'MEMBER#' },
          ConsistentRead: true,
          ...(startKey && { ExclusiveStartKey: startKey }),
        }),
      )
      for (const item of page.Items ?? []) items.push(memberItemSchema.parse(item))
      startKey = page.LastEvaluatedKey
    } while (startKey)
    return items
  }

  type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

  /**
   * Changes or removes (`role: null`) one member in a transaction that keeps the tree an owner
   * and checks `by` is still one, retrying when another change to the tree wins the race.
   * Answers with the member as they were, or undefined when they aren't one.
   */
  async function changeMembership(
    treeId: string,
    userId: string,
    role: Role | null,
    by: string,
    { byAdmin = false }: ChangeOptions,
    write: (key: Key, current: Role) => TransactItem,
  ): Promise<MemberItem | undefined> {
    /** What the tree's history says of it (#209); nothing for a role given again. */
    const summaryOf = (current: Role): HistorySummary | undefined => {
      if (role === null) {
        return by === userId && !byAdmin
          ? { kind: 'member_left' }
          : { kind: 'member_removed', memberId: userId }
      }
      return role === current ? undefined : { kind: 'member_role', memberId: userId, role }
    }
    for (let attempt = 1; ; attempt += 1) {
      const members = await queryTreeMembers(treeId)
      const target = members.find((member) => member.userId === userId)
      if (!target) return undefined
      if (leavesNoOwner(members, { userId, role })) throw new LastOwnerError()
      const asking = members.find((member) => member.userId === by)
      // Someone may always leave; anyone else's change needs an owner, or the admin, asking.
      const ownerAsks = !byAdmin && by !== userId
      if (ownerAsks && asking?.role !== 'owner') throw new NoLongerOwnerError()

      const memberKey = (id: string) => ({ PK: `TREE#${treeId}`, SK: `MEMBER#${id}` })
      const stillOwner = (id: string): TransactItem => ({
        ConditionCheck: {
          TableName: tableName,
          Key: memberKey(id),
          ConditionExpression: '#role = :owner',
          ExpressionAttributeNames: { '#role': 'role' },
          ExpressionAttributeValues: { ':owner': 'owner' },
        },
      })
      const items: TransactItem[] = [write(memberKey(userId), target.role)]
      const checked = new Set([userId])
      if (ownerAsks) {
        items.push(stillOwner(by))
        checked.add(by)
      }
      // When an owner stops being one, another owner must stay one as it happens.
      if (target.role === 'owner' && role !== 'owner') {
        const other = members.find((member) => member.role === 'owner' && member.userId !== userId)
        if (other && !checked.has(other.userId)) items.push(stillOwner(other.userId))
      }
      const summary = summaryOf(target.role)
      if (summary) {
        const entry = summaryEntry({ userId: by, admin: byAdmin }, summary, now())
        items.push(entryPut(tableName, treeId, entry))
      }

      try {
        await client.send(new TransactWriteCommand({ TransactItems: items }))
        return target
      } catch (error) {
        if (!isCancelled(error) || attempt >= MAX_CHANGE_ATTEMPTS) throw error
        await wait(attempt)
      }
    }
  }
}
