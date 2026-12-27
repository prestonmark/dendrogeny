import type { MembershipRepository } from '../members/repository.ts'
import type { Tree, TreeRepository } from '../trees/repository.ts'
import type { InviteOptions } from './args.ts'

const PROJECT = 'dendrogeny'

/** A problem the person running the script can fix. Nothing was changed by the step that failed. */
export class InviteError extends Error {
  override name = 'InviteError'
}

/** A Cognito user, as far as inviting needs to know. */
export interface UserAccount {
  /** The user's `sub`, which memberships are keyed by. */
  userId: string
  status: string
}

export interface UserAccounts {
  findUserPoolId(name: string): Promise<string>
  findUser(poolId: string, email: string): Promise<UserAccount | undefined>
  /** Creates a user with a verified email, no password, and no email from Cognito. */
  createUser(poolId: string, email: string): Promise<UserAccount>
}

export interface InviteDependencies {
  users: UserAccounts
  trees: TreeRepository
  memberships: MembershipRepository
  /** Asks a question and returns the typed answer. */
  confirm(question: string): Promise<string>
  /** Shows a line of progress to the person running the script. */
  print(line: string): void
  newTreeId(): string
}

type Target = { kind: 'existing'; treeId: string } | { kind: 'new'; tree: Tree }

/**
 * Adds a person to a tree. Lookups come first and writes last, so a refusal changes nothing,
 * and running it again for the same person changes nothing.
 *
 * Output names only IDs and what was passed in: never other people's details or the names of
 * existing trees.
 */
export async function runInvite(options: InviteOptions, deps: InviteDependencies): Promise<void> {
  const { env, email, role } = options

  if (env === 'prod') {
    const answer = await deps.confirm(`This changes prod. Type "prod" to add ${email} as ${role}: `)
    if (answer.trim() !== 'prod') throw new InviteError('Cancelled: nothing was changed.')
  }

  const poolId = await deps.users.findUserPoolId(`${PROJECT}-${env}-users`)
  const target = await chooseTree(options, deps)

  let user = await deps.users.findUser(poolId, email)
  if (user) {
    deps.print(`User ${email}: already exists (${user.status}), ID ${user.userId}`)
  } else {
    user = await deps.users.createUser(poolId, email)
    deps.print(`User ${email}: created (${user.status}), ID ${user.userId}`)
  }

  if (target.kind === 'new') {
    const { tree } = target
    await deps.trees.createTreeWithOwner(tree, {
      treeId: tree.treeId,
      userId: user.userId,
      role: 'owner',
      email,
    })
    deps.print(`Tree ${tree.treeId}: created "${tree.name}" with ${email} as owner`)
    return
  }

  const { treeId } = target
  const existing = await deps.memberships.getMembership(treeId, user.userId)
  if (existing?.role === role) {
    deps.print(`Tree ${treeId}: ${email} is already a member as ${role}; nothing changed`)
    return
  }
  if (existing) {
    throw new InviteError(
      `${email} is already a member of tree ${treeId} as ${existing.role}. ` +
        "Changing roles isn't supported yet; nothing was changed.",
    )
  }
  await deps.memberships.addMembership({ treeId, userId: user.userId, role, email })
  deps.print(`Tree ${treeId}: added ${email} as ${role}`)
}

async function chooseTree(options: InviteOptions, deps: InviteDependencies): Promise<Target> {
  const { env, role, treeId, treeName } = options

  if (treeId !== undefined) {
    const tree = await deps.trees.getTree(treeId)
    if (!tree) throw new InviteError(`Tree ${treeId} doesn't exist in ${env}; nothing was changed.`)
    return { kind: 'existing', treeId }
  }

  const ids = await deps.trees.listTreeIds()
  if (ids.length === 1 && ids[0] !== undefined) return { kind: 'existing', treeId: ids[0] }
  if (ids.length > 1) {
    throw new InviteError(
      `${env} has ${String(ids.length)} trees; choose one with --tree:\n  ${ids.join('\n  ')}`,
    )
  }

  if (treeName === undefined) {
    throw new InviteError(`${env} has no tree yet. Pass --name "<tree name>" to create one.`)
  }
  if (role !== 'owner') {
    throw new InviteError("A new tree's first member must be its owner: use --role owner.")
  }
  return { kind: 'new', tree: { treeId: deps.newTreeId(), name: treeName } }
}
