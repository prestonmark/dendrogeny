import { z } from 'zod'
import { invitationRequestSchema, memberSchema } from './members.ts'
import { roleSchema } from './roles.ts'
import { createTreeRequestSchema } from './trees.ts'

/**
 * What the site's admin sees and sends (ADR 0012, #123): accounts and trees, with who belongs
 * to which, and never family data.
 */

/** One page of a list: at most what Cognito's ListUsers gives in one call. */
export const ADMIN_PAGE_SIZE = 50

/** An account as the admin's list shows it. */
export const ACCOUNT_STATUSES = ['invited', 'joined', 'sign_in_off'] as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

/**
 * Sign-in off when Cognito has the account disabled, otherwise joined once any membership has
 * been joined, otherwise invited (ADR 0012).
 */
export function accountStatus({
  enabled,
  joinedAny,
}: {
  enabled: boolean
  joinedAny: boolean
}): AccountStatus {
  if (!enabled) return 'sign_in_off'
  return joinedAny ? 'joined' : 'invited'
}

export const adminMembershipSchema = z.object({
  treeId: z.string().min(1),
  treeName: z.string(),
  role: roleSchema,
})

/** `GET /api/admin/users/:userId`, and each account in the list. */
export const adminUserSchema = z.object({
  userId: z.string().min(1),
  email: z.string().optional(),
  status: z.enum(ACCOUNT_STATUSES),
  createdAt: z.iso.datetime().optional(),
  memberships: z.array(adminMembershipSchema),
})

/** `GET /api/admin/users?cursor=`: one page, and the cursor for the next when there's more. */
export const adminUserListSchema = z.object({
  users: z.array(adminUserSchema),
  nextCursor: z.string().optional(),
})

/** Each tree in the admin's list: who owns it and how many belong, never what's in it. */
export const adminTreeSchema = z.object({
  treeId: z.string().min(1),
  name: z.string(),
  /** Left out for trees made before it was kept. */
  createdAt: z.iso.datetime().optional(),
  memberCount: z.number().int().min(0),
  owners: z.array(z.object({ userId: z.string().min(1), email: z.string().optional() })),
})

/** `GET /api/admin/trees?cursor=`. */
export const adminTreeListSchema = z.object({
  trees: z.array(adminTreeSchema),
  nextCursor: z.string().optional(),
})

/** `GET /api/admin/trees/:treeId`: the tree with its members, as its owners see them. */
export const adminTreeDetailSchema = adminTreeSchema.extend({ members: z.array(memberSchema) })

/** `POST /api/admin/trees`: a tree for an owner, new or not, who is invited to it. */
export const adminTreeRequestSchema = z.strictObject({
  name: createTreeRequestSchema.shape.name,
  ownerEmail: invitationRequestSchema.shape.email,
})

/**
 * `PUT /api/admin/users/:userId/sign-in` (#124): turning an account's sign-in off, which
 * disables it and signs it out everywhere, or back on.
 */
export const adminSignInRequestSchema = z.strictObject({ enabled: z.boolean() })

export type AdminMembership = z.infer<typeof adminMembershipSchema>
export type AdminUser = z.infer<typeof adminUserSchema>
export type AdminUserList = z.infer<typeof adminUserListSchema>
export type AdminTree = z.infer<typeof adminTreeSchema>
export type AdminTreeList = z.infer<typeof adminTreeListSchema>
export type AdminTreeDetail = z.infer<typeof adminTreeDetailSchema>
export type AdminTreeRequest = z.infer<typeof adminTreeRequestSchema>
export type AdminSignInRequest = z.infer<typeof adminSignInRequestSchema>
