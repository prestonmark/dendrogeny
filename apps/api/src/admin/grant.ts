import { ADMIN_GROUP } from '../auth/groups.ts'
import type { AdminOptions } from './script-args.ts'

const PROJECT = 'dendrogeny'

/** A problem the person running the script can fix. Nothing was changed. */
export class AdminScriptError extends Error {
  override name = 'AdminScriptError'
}

/** An account, as the script needs it: its user ID to print, and its username for Cognito. */
export interface GroupMember {
  userId: string
  username: string
}

export interface AdminGroups {
  findUserPoolId: (name: string) => Promise<string>
  findUser: (poolId: string, email: string) => Promise<GroupMember | undefined>
  groupsOf: (poolId: string, username: string) => Promise<string[]>
  addToGroup: (poolId: string, username: string, group: string) => Promise<void>
  removeFromGroup: (poolId: string, username: string, group: string) => Promise<void>
}

export interface AdminGrantDependencies {
  groups: AdminGroups
  /** Asks a question and returns the typed answer. */
  confirm: (question: string) => Promise<string>
  /** Shows a line to the person running the script. */
  print: (line: string) => void
}

/**
 * Adds someone to the admins group, or removes them (ADR 0012). Looks everything up before
 * changing anything; running it again changes nothing. Prints user IDs, never the email.
 */
export async function runAdminGrant(
  { env, email, remove }: AdminOptions,
  { groups, confirm, print }: AdminGrantDependencies,
): Promise<void> {
  if (env === 'prod') {
    const answer = await confirm(
      `This changes prod. Type "prod" to ${remove ? 'remove' : 'add'} an admin: `,
    )
    if (answer.trim() !== 'prod') throw new AdminScriptError('Cancelled: nothing was changed.')
  }

  const poolId = await groups.findUserPoolId(`${PROJECT}-${env}-users`)
  const user = await groups.findUser(poolId, email)
  if (!user) {
    throw new AdminScriptError(
      `No account in ${env} has that email. Invite them to a tree first; nothing was changed.`,
    )
  }
  const isAdmin = (await groups.groupsOf(poolId, user.username)).includes(ADMIN_GROUP)
  const who = `User ${user.userId}`

  if (remove) {
    if (!isAdmin) {
      print(`${who}: not in ${ADMIN_GROUP} in ${env}; nothing changed`)
      return
    }
    await groups.removeFromGroup(poolId, user.username, ADMIN_GROUP)
    // The API reads the group from the access token, which lasts an hour (infra/modules/auth).
    print(
      `${who}: removed from ${ADMIN_GROUP} in ${env}. A sign-in already open keeps admin access until its access token expires, within an hour.`,
    )
    return
  }

  if (isAdmin) {
    print(`${who}: already in ${ADMIN_GROUP} in ${env}; nothing changed`)
    return
  }
  await groups.addToGroup(poolId, user.username, ADMIN_GROUP)
  print(`${who}: added to ${ADMIN_GROUP} in ${env}`)
}
