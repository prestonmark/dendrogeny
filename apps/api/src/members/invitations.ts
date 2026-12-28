import {
  invitationRequestSchema,
  MAX_INVITATIONS_PER_DAY,
  MAX_MEMBERS_PER_TREE,
  type Member,
} from '@dendrogeny/domain'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { AuthEnv, createAuth } from '../auth/middleware.ts'
import { invitationEmail, type Site } from '../email/invitation.ts'
import type { Mailer } from '../email/mailer.ts'
import type { TreeRepository } from '../trees/repository.ts'
import {
  AlreadyMemberError,
  InvitationLimitError,
  type MembershipRepository,
} from './repository.ts'

/** The body is `{ "email": "<address>", "role": "<role>" }`. */
const MAX_BODY_BYTES = 1_000

export interface InvitationRouteOptions {
  memberships: MembershipRepository
  accounts: AccountDirectory
  trees: TreeRepository
  mailer: Mailer
  site: Site
}

const errorType = (error: unknown) => (error instanceof Error ? error.name : 'unknown')

/** IDs, counts and outcomes only: never emails or tree names (CLAUDE.md). */
function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) {
  console[level](JSON.stringify({ level, event, ...fields }))
}

/**
 * Inviting people to a tree by email (ADR 0012, #118):
 *
 * - `POST /trees/:treeId/invitations` (owner) with `{ email, role }` finds or creates their
 *   account, adds them, and emails them.
 * - `POST /trees/:treeId/members/:userId/invitation` (owner) emails a member who hasn't
 *   signed in yet again.
 *
 * Both count against the tree's 20 emails a day. When the email fails, the member stays and
 * the answer is 502 `email_failed` with them, so the owner can send it again.
 */
export function invitationRoutes(
  { memberships, accounts, trees, mailer, site }: InvitationRouteOptions,
  auth: ReturnType<typeof createAuth>,
) {
  const routes = new Hono<AuthEnv>()
  const limit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'request_too_large' }, 413),
  })

  /** Sends the email, answering with the member, or 502 when it couldn't be sent. */
  async function sendInvitation(
    c: Context<AuthEnv>,
    {
      treeId,
      member,
      email,
      kind,
    }: { treeId: string; member: Member; email: string; kind: 'invited' | 'added' },
    status: 200 | 201,
  ) {
    const tree = await trees.getTree(treeId)
    if (!tree) return c.json({ error: 'not_found' }, 404)
    const message = invitationEmail({ kind, treeName: tree.name, role: member.role, site })
    try {
      await mailer.send({ to: email, ...message })
    } catch (error) {
      log('error', 'invitation_not_sent', {
        treeId,
        userId: member.userId,
        errorType: errorType(error),
      })
      return c.json({ error: 'email_failed', member }, 502)
    }
    log('info', 'invitation_sent', { treeId, userId: member.userId, kind, by: c.var.userId })
    return c.json(member, status)
  }

  /** Finds the account for the address, or creates one; `created` says which. */
  async function accountFor(email: string): Promise<{ userId: string; created: boolean }> {
    const found = await accounts.findByEmail(email)
    if (found !== undefined) return { userId: found, created: false }
    try {
      return { userId: await accounts.createAccount(email), created: true }
    } catch (error) {
      // Created by another request between the lookup and now.
      if (errorType(error) !== 'UsernameExistsException') throw error
      const raced = await accounts.findByEmail(email)
      if (raced === undefined) throw error
      return { userId: raced, created: false }
    }
  }

  /** Deletes an account made for an invitation that was then refused. */
  async function undoAccount(userId: string) {
    try {
      await accounts.deleteAccount(userId)
    } catch (error) {
      // An account in no tree can sign in but sees nothing, and the admin can delete it.
      log('error', 'account_not_deleted', { userId, errorType: errorType(error) })
    }
  }

  routes.post('/trees/:treeId/invitations', auth.requireRole('owner'), limit, async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'invalid_request', issues: [{ path: [], code: 'invalid_json' }] }, 400)
    }
    const parsed = invitationRequestSchema.safeParse(body)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        code: issue.code,
      }))
      return c.json({ error: 'invalid_request', issues }, 400)
    }
    const { email, role } = parsed.data
    const treeId = c.req.param('treeId')

    // Each refusal comes before an account is created, where it can.
    const existing = await accounts.findByEmail(email)
    if (existing !== undefined && (await memberships.getMember(treeId, existing))) {
      return c.json({ error: 'already_member' }, 409)
    }
    // Checked just before, not with the write: two invitations at once may make 101.
    if ((await memberships.listMembers(treeId)).length >= MAX_MEMBERS_PER_TREE) {
      return c.json({ error: 'member_limit' }, 409)
    }
    if ((await memberships.invitationsToday(treeId)) >= MAX_INVITATIONS_PER_DAY) {
      return c.json({ error: 'invitation_limit' }, 429)
    }

    const { userId, created } = await accountFor(email)
    let member: Member
    try {
      member = await memberships.inviteMember({
        treeId,
        userId,
        role,
        email,
        invitedBy: c.var.userId,
      })
    } catch (error) {
      if (created) await undoAccount(userId)
      if (error instanceof AlreadyMemberError) return c.json({ error: 'already_member' }, 409)
      if (error instanceof InvitationLimitError) {
        return c.json({ error: 'invitation_limit' }, 429)
      }
      throw error
    }
    log('info', 'member_invited', { treeId, userId, role, by: c.var.userId, created })
    return sendInvitation(c, { treeId, member, email, kind: created ? 'invited' : 'added' }, 201)
  })

  routes.post('/trees/:treeId/members/:userId/invitation', auth.requireRole('owner'), async (c) => {
    const treeId = c.req.param('treeId')
    const userId = c.req.param('userId')
    const member = await memberships.getMember(treeId, userId)
    if (!member) return c.json({ error: 'not_found' }, 404)
    if (member.status === 'joined') return c.json({ error: 'already_joined' }, 409)
    // Members added before emails were kept have theirs looked up.
    const email = member.email ?? (await accounts.emailOf(userId))
    if (email === undefined) return c.json({ error: 'no_account' }, 409)

    try {
      await memberships.countInvitation(treeId)
    } catch (error) {
      if (error instanceof InvitationLimitError) {
        return c.json({ error: 'invitation_limit' }, 429)
      }
      throw error
    }
    return sendInvitation(c, { treeId, member, email, kind: 'invited' }, 200)
  })

  return routes
}
