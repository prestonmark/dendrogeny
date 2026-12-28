import { z } from 'zod'
import { roleSchema, type Role } from './roles.ts'

/**
 * A tree's members as its owners see them (ADR 0012). A member is invited until their first
 * sign-in, and joined after it.
 */
export const MEMBER_STATUSES = ['invited', 'joined'] as const

export const memberSchema = z.object({
  userId: z.string().min(1),
  /** Left out for members added before emails were kept, until the backfill fills it in. */
  email: z.string().optional(),
  role: roleSchema,
  status: z.enum(MEMBER_STATUSES),
  invitedAt: z.iso.datetime().optional(),
  joinedAt: z.iso.datetime().optional(),
})

export type Member = z.infer<typeof memberSchema>

/** Response of GET /api/trees/:treeId/members. */
export const memberListSchema = z.object({ members: z.array(memberSchema) })

export type MemberList = z.infer<typeof memberListSchema>

/** Body of PUT /api/trees/:treeId/members/:userId/role. */
export const roleChangeRequestSchema = z.strictObject({ role: roleSchema })

export type RoleChangeRequest = z.infer<typeof roleChangeRequestSchema>

/** At most this many members in a tree (ADR 0012): a limit against misuse, not a plan. */
export const MAX_MEMBERS_PER_TREE = 100

/** At most this many invitation emails per tree per UTC day, resends included (ADR 0012). */
export const MAX_INVITATIONS_PER_DAY = 20

/** The longest address email allows (RFC 5321). */
const MAX_EMAIL_LENGTH = 254

/**
 * Body of POST /api/trees/:treeId/invitations. The email is trimmed and lowercased, as Cognito
 * holds it. Quotes are refused: Zod's email check allows none, and addresses never need them.
 */
export const invitationRequestSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(
      z
        .email()
        .max(MAX_EMAIL_LENGTH)
        .refine((email) => !email.includes('"')),
    ),
  role: roleSchema,
})

export type InvitationRequest = z.infer<typeof invitationRequestSchema>

/**
 * Whether a change would leave the tree with no owner: removing someone (`role: null`) or
 * giving them `role`. A tree always keeps at least one owner (ADR 0012).
 */
export function leavesNoOwner(
  members: readonly { userId: string; role: Role }[],
  change: { userId: string; role: Role | null },
): boolean {
  const target = members.find((member) => member.userId === change.userId)
  if (target?.role !== 'owner' || change.role === 'owner') return false
  return !members.some((member) => member.userId !== change.userId && member.role === 'owner')
}
