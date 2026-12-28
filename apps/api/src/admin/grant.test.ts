import { describe, expect, it, vi } from 'vitest'
import { AdminScriptError, runAdminGrant, type AdminGrantDependencies } from './grant.ts'
import type { AdminOptions } from './script-args.ts'

// What `pnpm admin` does (ADR 0012, #122). It looks everything up before changing anything,
// running it again changes nothing, and it prints user IDs only, never the email.

const EMAIL = 'person@example.com'
const USER_ID = 'user-1'
const POOL_ID = 'pool-1'

function fakes({
  exists = true,
  groups = [] as string[],
  answer = 'prod',
}: { exists?: boolean; groups?: string[]; answer?: string } = {}) {
  const held = [...groups]
  const calls: string[] = []
  const output: string[] = []
  const deps: AdminGrantDependencies = {
    groups: {
      findUserPoolId: vi.fn((name: string) => {
        calls.push(`findUserPoolId ${name}`)
        return Promise.resolve(POOL_ID)
      }),
      findUser: vi.fn((_pool: string, email: string) => {
        calls.push(`findUser ${email}`)
        return Promise.resolve(exists ? { userId: USER_ID, username: 'username-1' } : undefined)
      }),
      groupsOf: vi.fn((_pool: string, username: string) => {
        calls.push(`groupsOf ${username}`)
        return Promise.resolve([...held])
      }),
      addToGroup: vi.fn((_pool: string, username: string, group: string) => {
        calls.push(`addToGroup ${username} ${group}`)
        held.push(group)
        return Promise.resolve()
      }),
      removeFromGroup: vi.fn((_pool: string, username: string, group: string) => {
        calls.push(`removeFromGroup ${username} ${group}`)
        held.splice(held.indexOf(group), 1)
        return Promise.resolve()
      }),
    },
    confirm: vi.fn((question: string) => {
      calls.push(`confirm ${question}`)
      return Promise.resolve(answer)
    }),
    print: (line: string) => {
      output.push(line)
    },
  }
  return { deps, calls, output, held }
}

const options = (overrides: Partial<AdminOptions> = {}): AdminOptions => ({
  env: 'dev',
  email: EMAIL,
  remove: false,
  ...overrides,
})

describe('runAdminGrant', () => {
  it("adds the account to the environment's admins group, by its own username", async () => {
    const { deps, calls, output, held } = fakes()
    await runAdminGrant(options(), deps)
    expect(calls).toEqual([
      'findUserPoolId dendrogeny-dev-users',
      `findUser ${EMAIL}`,
      'groupsOf username-1',
      'addToGroup username-1 admins',
    ])
    expect(held).toEqual(['admins'])
    expect(output).toEqual([`User ${USER_ID}: added to admins in dev`])
  })

  it('changes nothing for someone already an admin', async () => {
    const { deps, output } = fakes({ groups: ['admins'] })
    await runAdminGrant(options(), deps)
    expect(deps.groups.addToGroup).not.toHaveBeenCalled()
    expect(output).toEqual([`User ${USER_ID}: already in admins in dev; nothing changed`])
  })

  it('removes the account from the group, saying when that takes effect', async () => {
    const { deps, output, held } = fakes({ groups: ['admins'] })
    await runAdminGrant(options({ remove: true }), deps)
    expect(deps.groups.removeFromGroup).toHaveBeenCalledExactlyOnceWith(
      POOL_ID,
      'username-1',
      'admins',
    )
    expect(held).toEqual([])
    expect(output).toEqual([
      `User ${USER_ID}: removed from admins in dev. A sign-in already open keeps admin access until its access token expires, within an hour.`,
    ])
  })

  it('changes nothing when removing someone who is not an admin', async () => {
    const { deps, output } = fakes()
    await runAdminGrant(options({ remove: true }), deps)
    expect(deps.groups.removeFromGroup).not.toHaveBeenCalled()
    expect(output).toEqual([`User ${USER_ID}: not in admins in dev; nothing changed`])
  })

  it('refuses an email with no account, changing nothing', async () => {
    const { deps } = fakes({ exists: false })
    const error: unknown = await runAdminGrant(options(), deps).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AdminScriptError)
    expect((error as Error).message).toBe(
      'No account in dev has that email. Invite them to a tree first; nothing was changed.',
    )
    expect(deps.groups.addToGroup).not.toHaveBeenCalled()
  })

  it('asks for "prod" to be typed before changing prod, then goes ahead', async () => {
    const { deps, calls } = fakes()
    await runAdminGrant(options({ env: 'prod' }), deps)
    expect(calls[0]).toBe('confirm This changes prod. Type "prod" to add an admin: ')
    expect(calls).toContain('findUserPoolId dendrogeny-prod-users')
    expect(deps.groups.addToGroup).toHaveBeenCalledOnce()
  })

  it('says what removing in prod will do when it asks', async () => {
    const { deps, calls } = fakes({ groups: ['admins'] })
    await runAdminGrant(options({ env: 'prod', remove: true }), deps)
    expect(calls[0]).toBe('confirm This changes prod. Type "prod" to remove an admin: ')
  })

  it.each(['', 'yes', 'PROD', 'dev'])(
    'stops in prod when %j is typed, before looking anything up',
    async (answer) => {
      const { deps, calls } = fakes({ answer })
      await expect(runAdminGrant(options({ env: 'prod' }), deps)).rejects.toThrow(
        'Cancelled: nothing was changed.',
      )
      expect(calls).toHaveLength(1)
    },
  )

  it('never asks in dev', async () => {
    const { deps } = fakes()
    await runAdminGrant(options(), deps)
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  it('never prints the email address', async () => {
    for (const world of [{}, { groups: ['admins'] }]) {
      for (const remove of [false, true]) {
        const { deps, output } = fakes(world)
        await runAdminGrant(options({ remove }), deps)
        expect(output.join('\n')).not.toContain('@')
      }
    }
  })
})
