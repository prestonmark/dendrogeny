import { randomUUID } from 'node:crypto'
import { apiErrorSchema, memberListSchema, memberSchema } from '@dendrogeny/domain'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAccountDirectory } from '../accounts/memory.ts'
import { createMemoryMailer } from '../email/memory.ts'
import { createLocalApp } from '../local/app.ts'
import { accessCases, type Caller, type SignedInCaller } from '../testing/callers.ts'
import { callAs, createTestTable, seedWorld } from '../testing/dynamodb.ts'
import { createDynamoMembershipRepository } from './dynamodb.ts'

// Inviting by email, and sending an invitation again (ADR 0012, #118).

const table = await createTestTable()
afterAll(() => table.drop())
afterEach(() => {
  vi.restoreAllMocks()
})

const memberships = createDynamoMembershipRepository(table)
const SITE = { name: 'Example Family Tree', url: 'https://tree.example.com' }

/** A world of its own, an account for each of its people, and a mailer that keeps what it sends. */
async function setUp() {
  const world = await seedWorld(table)
  const accounts = createMemoryAccountDirectory(
    Object.fromEntries(
      Object.entries(world.emails).map(([caller, email]) => [
        world.users[caller as SignedInCaller],
        email,
      ]),
    ),
  )
  const mailer = createMemoryMailer()
  const app = createLocalApp(table, { accounts, mailer, site: SITE })
  const call = (caller: Caller, path: string, init: RequestInit = {}) =>
    callAs(app, world, caller, path, init)
  const invite = (body: unknown, caller: Caller = 'owner') =>
    call(caller, `/api/trees/${world.tree.treeId}/invitations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  const resend = (userId: string, caller: Caller = 'owner') =>
    call(caller, `/api/trees/${world.tree.treeId}/members/${userId}/invitation`, {
      method: 'POST',
    })
  const members = async () =>
    memberListSchema.parse(
      await (await call('owner', `/api/trees/${world.tree.treeId}/members`)).json(),
    ).members
  return { world, accounts, mailer, call, invite, resend, members }
}

const newAddress = () => `new-${randomUUID().slice(0, 8)}@example.com`

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status)
  return apiErrorSchema.parse(await response.json()).error
}

describe('POST /api/trees/:treeId/invitations', () => {
  it.each(accessCases('owner', 201))('answers the %s with %i', async (caller, status) => {
    const { invite } = await setUp()
    expect((await invite({ email: newAddress(), role: 'viewer' }, caller)).status).toBe(status)
  })

  it('creates an account for someone new, adds them as invited, and emails them', async () => {
    const { world, accounts, mailer, invite, members } = await setUp()
    const email = newAddress()
    const response = await invite({ email, role: 'editor' })

    expect(response.status).toBe(201)
    const member = memberSchema.parse(await response.json())
    expect(member).toMatchObject({ email, role: 'editor', status: 'invited' })
    expect(accounts.created).toEqual([member.userId])
    expect(await members()).toContainEqual(member)

    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]?.to).toBe(email)
    expect(mailer.sent[0]?.subject).toBe(`You're invited to ${world.tree.name} on ${SITE.name}`)
    expect(mailer.sent[0]?.text).toContain(SITE.url)
  })

  it('takes the address trimmed and in lower case', async () => {
    const { mailer, invite } = await setUp()
    const email = newAddress()
    const response = await invite({ email: `  ${email.toUpperCase()} `, role: 'viewer' })
    expect(memberSchema.parse(await response.json()).email).toBe(email)
    expect(mailer.sent[0]?.to).toBe(email)
  })

  it('adds someone with an account already, without a new one, and tells them they were added', async () => {
    const { world, accounts, mailer, invite } = await setUp()
    const response = await invite({ email: world.emails.nonMember, role: 'viewer' })
    expect(response.status).toBe(201)
    expect(memberSchema.parse(await response.json()).userId).toBe(world.users.nonMember)
    expect(accounts.created).toEqual([])
    expect(mailer.sent[0]?.subject).toBe(`You've been added to ${world.tree.name} on ${SITE.name}`)
  })

  it('adds a member of another tree to this one too', async () => {
    const { world, invite } = await setUp()
    const response = await invite({ email: world.emails.otherTreeMember, role: 'viewer' })
    expect(response.status).toBe(201)
  })

  it('refuses someone who is a member already, sending nothing', async () => {
    const { world, mailer, invite } = await setUp()
    expect(await errorOf(await invite({ email: world.emails.viewer, role: 'owner' }), 409)).toBe(
      'already_member',
    )
    expect(mailer.sent).toEqual([])
  })

  it.each([
    ['an address that is not one', { email: 'not-an-email', role: 'viewer' }],
    ['an unknown role', { email: 'person@example.com', role: 'admin' }],
    ['something that is not JSON', '{'],
  ])('refuses %s', async (_case, body) => {
    const { mailer, invite } = await setUp()
    expect(await errorOf(await invite(body), 400)).toBe('invalid_request')
    expect(mailer.sent).toEqual([])
  })

  it('stops at 100 members, creating no account and sending nothing', async () => {
    const { world, accounts, mailer, invite } = await setUp()
    // The world has 3 members; fill the tree to 100.
    for (let added = 0; added < 97; added += 1) {
      await memberships.addMembership({
        treeId: world.tree.treeId,
        userId: randomUUID(),
        role: 'viewer',
      })
    }
    expect(await errorOf(await invite({ email: newAddress(), role: 'viewer' }), 409)).toBe(
      'member_limit',
    )
    expect(accounts.created).toEqual([])
    expect(mailer.sent).toEqual([])
  })

  it('stops at 20 emails a day for the tree, leaving no account behind', async () => {
    const { accounts, mailer, invite } = await setUp()
    for (let sent = 0; sent < 20; sent += 1) {
      expect((await invite({ email: newAddress(), role: 'viewer' })).status).toBe(201)
    }
    const created = accounts.created.length
    expect(await errorOf(await invite({ email: newAddress(), role: 'viewer' }), 429)).toBe(
      'invitation_limit',
    )
    expect(mailer.sent).toHaveLength(20)
    // An account made for the refused invitation is deleted again.
    expect(accounts.created.length - accounts.deleted.length).toBe(created)
  })

  it('keeps the member and says so when the email fails, so it can be sent again', async () => {
    const { mailer, invite, resend, members } = await setUp()
    mailer.failing = true
    const email = newAddress()
    const response = await invite({ email, role: 'viewer' })

    expect(response.status).toBe(502)
    const body = apiErrorSchema.extend({ member: memberSchema }).parse(await response.json())
    expect(body.error).toBe('email_failed')
    expect(body.member.email).toBe(email)
    expect((await members()).map((member) => member.email)).toContain(email)

    mailer.failing = false
    expect((await resend(body.member.userId)).status).toBe(200)
    expect(mailer.sent.map((sent) => sent.to)).toEqual([email])
  })

  it('logs no email addresses', async () => {
    const lines: string[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '),
        )
      })
    }
    const { mailer, invite } = await setUp()
    await invite({ email: newAddress(), role: 'viewer' })
    mailer.failing = true
    await invite({ email: newAddress(), role: 'viewer' })
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join('\n')).not.toContain('@')
  })
})

describe('POST /api/trees/:treeId/members/:userId/invitation (sending again)', () => {
  it.each(accessCases('owner', 200))('answers the %s with %i', async (caller, status) => {
    const { world, resend } = await setUp()
    expect((await resend(world.users.viewer, caller)).status).toBe(status)
  })

  it('emails a member who has not signed in yet, at the address they were invited at', async () => {
    const { world, mailer, resend } = await setUp()
    const response = await resend(world.users.viewer)
    expect(memberSchema.parse(await response.json()).userId).toBe(world.users.viewer)
    expect(mailer.sent.map((sent) => sent.to)).toEqual([world.emails.viewer])
    expect(mailer.sent[0]?.subject).toBe(`You're invited to ${world.tree.name} on ${SITE.name}`)
  })

  it('refuses a member who has joined', async () => {
    const { world, mailer, call, resend } = await setUp()
    await call('viewer', '/api/me')
    expect(await errorOf(await resend(world.users.viewer), 409)).toBe('already_joined')
    expect(mailer.sent).toEqual([])
  })

  it("answers 404 for someone who isn't a member, including another tree's", async () => {
    const { world, resend } = await setUp()
    expect(await errorOf(await resend(world.users.nonMember), 404)).toBe('not_found')
    expect(await errorOf(await resend(world.users.otherTreeMember), 404)).toBe('not_found')
  })

  it('looks up the address of a member added before emails were kept, from their account', async () => {
    const { world, accounts, mailer, resend } = await setUp()
    const email = newAddress()
    const userId = await accounts.createAccount(email)
    await memberships.addMembership({ treeId: world.tree.treeId, userId, role: 'viewer' })
    expect((await resend(userId)).status).toBe(200)
    expect(mailer.sent.map((sent) => sent.to)).toEqual([email])
  })

  it('refuses a member with no account to email', async () => {
    const { world, mailer, resend } = await setUp()
    const userId = randomUUID()
    await memberships.addMembership({ treeId: world.tree.treeId, userId, role: 'viewer' })
    expect(await errorOf(await resend(userId), 409)).toBe('no_account')
    expect(mailer.sent).toEqual([])
  })

  it('counts against the same 20 a day', async () => {
    const { world, resend } = await setUp()
    for (let sent = 0; sent < 20; sent += 1) {
      expect((await resend(world.users.viewer)).status).toBe(200)
    }
    expect(await errorOf(await resend(world.users.viewer), 429)).toBe('invitation_limit')
  })

  it('says so when the email fails', async () => {
    const { world, mailer, resend } = await setUp()
    mailer.failing = true
    expect(await errorOf(await resend(world.users.viewer), 502)).toBe('email_failed')
  })
})
