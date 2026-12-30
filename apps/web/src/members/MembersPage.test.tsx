import type { Me, Member, Role, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, GRAPH } from '../testing/fake-api.ts'

// The Members page, inviting, roles, removing and leaving a tree (#119), in the whole app.
// Made-up people and addresses.

beforeEach(() => {
  // The tree view checks for reduced motion.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN = 'access-token-1'
const TREE = 'tree-a'
const ME_ID = 'user-1'
const ASH = 'ash@example.com'
const BIRCH = 'birch@example.com'
const CEDAR = 'cedar@example.com'
const MEMBERS_PAGE = `/trees/${TREE}/members`

const tree = (role: Role): TreeSummary => ({ treeId: TREE, name: 'Ash Family', role })
const OTHER: TreeSummary = { treeId: 'tree-b', name: 'Birch Family', role: 'viewer' }

/** The caller, ash@, an owner, with an editor who has joined and a viewer still invited. */
function sampleMembers(): Member[] {
  return [
    { userId: ME_ID, email: ASH, role: 'owner', status: 'joined' },
    { userId: 'user-2', email: BIRCH, role: 'editor', status: 'joined' },
    {
      userId: 'user-3',
      email: CEDAR,
      role: 'viewer',
      status: 'invited',
      invitedAt: '2026-12-27T10:00:00.000Z',
    },
    { userId: 'user-4', role: 'viewer', status: 'joined' },
  ]
}

/**
 * An API for the caller in Ash Family with the role given, and in Birch Family too unless
 * `onlyTree`. Its members change as the calls ask.
 */
function membersApi(
  role: Role,
  {
    members = sampleMembers(),
    onlyTree = false,
    ...overrides
  }: { members?: Member[]; onlyTree?: boolean } & Partial<Api> = {},
) {
  const held = [...members]
  let trees = onlyTree ? [tree(role)] : [tree(role), OTHER]
  const api = fakeApi({
    fetchMe: () => Promise.resolve<Me>({ userId: ME_ID, trees: [...trees] }),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchMembers: () => Promise.resolve(held.map((member) => ({ ...member }))),
    inviteMember: (_token, _tree, { email, role: invitedRole }) => {
      const member: Member = {
        userId: `user-${String(held.length + 1)}`,
        email,
        role: invitedRole,
        status: 'invited',
        invitedAt: '2026-12-27T12:00:00.000Z',
      }
      held.push(member)
      return Promise.resolve(member)
    },
    resendInvitation: (_token, _tree, userId) => {
      const member = held.find((each) => each.userId === userId)
      return member ? Promise.resolve(member) : Promise.reject(new ApiError(404, 'gone'))
    },
    changeRole: (_token, _tree, userId, newRole) => {
      const member = held.find((each) => each.userId === userId)
      if (!member) return Promise.reject(new ApiError(404, 'gone', 'not_found'))
      member.role = newRole
      return Promise.resolve({ ...member })
    },
    removeMember: (_token, _tree, userId) => {
      held.splice(
        held.findIndex((each) => each.userId === userId),
        1,
      )
      return Promise.resolve()
    },
    leaveTree: () => {
      trees = trees.filter((each) => each.treeId !== TREE)
      return Promise.resolve()
    },
    ...overrides,
  })
  return api
}

function renderAt(path: string, api: ReturnType<typeof fakeApi>) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const auth = {
    getUser: vi.fn<AuthClient['getUser']>(() =>
      Promise.resolve({ email: undefined, accessToken: TOKEN }),
    ),
    signIn: vi.fn<AuthClient['signIn']>(() => Promise.resolve()),
    completeSignIn: vi.fn<AuthClient['completeSignIn']>(() => Promise.reject(new Error('unused'))),
    signOut: vi.fn<AuthClient['signOut']>(() => Promise.resolve()),
    addPasskeyUrl: vi.fn<AuthClient['addPasskeyUrl']>(() => 'https://auth.example.com/passkeys'),
  }
  render(
    <App
      siteName="Example Family Tree"
      contactEmail="privacy@example.com"
      creatorName="Avery Example"
      auth={auth}
      api={api}
      history={history}
      queryClient={createQueryClient({ retry: false })}
    />,
  )
  return { history, auth }
}

/** The list of members, once loaded. */
const memberList = () => screen.findByRole('list', { name: 'Members of Ash Family' })

/** One member's row in the list, by what it shows. */
async function row(text: string) {
  const items = within(await memberList()).getAllByRole('listitem')
  const found = items.find((item) => item.textContent.includes(text))
  if (!found) throw new Error(`No member row showing ${text}`)
  return found
}

const inviteForm = () => screen.findByRole('form', { name: 'Invite someone' })

async function invite(email: string, role: Role = 'viewer') {
  const form = await inviteForm()
  fireEvent.change(within(form).getByLabelText('Email address'), { target: { value: email } })
  fireEvent.change(within(form).getByRole('combobox', { name: 'Role' }), {
    target: { value: role },
  })
  fireEvent.click(within(form).getByRole('button', { name: 'Send invitation' }))
}

async function openMenu() {
  // The tree's own header, once it has loaded, rather than the one shown while loading.
  const header = (await screen.findByRole('link', { name: 'Ash Family' })).closest('header')
  if (!header) throw new Error("The tree's name isn't in the header")
  fireEvent.click(within(header).getByRole('button', { name: 'Tree' }))
  return screen.getByRole('list', { name: 'Tree' })
}

describe("the tree's menu", () => {
  it('links owners to the Members page', async () => {
    const { history } = renderAt(`/trees/${TREE}`, membersApi('owner'))
    fireEvent.click(within(await openMenu()).getByRole('link', { name: 'Members' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Members' })).toBeDefined()
    expect(history.location.pathname).toBe(MEMBERS_PAGE)
  })

  it.each(['editor', 'viewer'] as const)('offers no Members link to the %s', async (role) => {
    renderAt(`/trees/${TREE}`, membersApi(role))
    const menu = await openMenu()
    expect(within(menu).queryByRole('link', { name: 'Members' })).toBeNull()
  })

  it.each(['owner', 'editor', 'viewer'] as const)(
    'offers the %s "Leave this tree"',
    async (role) => {
      renderAt(`/trees/${TREE}`, membersApi(role))
      expect(
        within(await openMenu()).getByRole('button', { name: 'Leave this tree' }),
      ).toBeDefined()
    },
  )
})

describe('the Members page', () => {
  it("lists each member's email, role and status, by the API's order", async () => {
    renderAt(MEMBERS_PAGE, membersApi('owner'))
    const items = within(await memberList()).getAllByRole('listitem')
    expect(items).toHaveLength(4)

    const you = await row(ASH)
    expect(within(you).getByText('(you)')).toBeDefined()
    expect(within(you).getByText('Joined')).toBeDefined()
    expect(within(you).getByRole<HTMLSelectElement>('combobox', { name: /^Role/ }).value).toBe(
      'owner',
    )

    const invited = await row(CEDAR)
    expect(within(invited).getByText('Invited')).toBeDefined()
    expect(within(invited).getByRole<HTMLSelectElement>('combobox', { name: /^Role/ }).value).toBe(
      'viewer',
    )

    expect(await row('No email recorded')).toBeDefined()
    expect(document.title).toBe('Members · Example Family Tree')
  })

  it.each(['editor', 'viewer'] as const)(
    'tells the %s only owners see it, without asking for the members',
    async (role) => {
      const api = membersApi(role)
      renderAt(MEMBERS_PAGE, api)
      expect(
        await screen.findByText("Only the tree's owners can see and invite members."),
      ).toBeDefined()
      expect(api.fetchMembers).not.toHaveBeenCalled()
    },
  )

  it("says so when the members can't be loaded, and tries again", async () => {
    const api = membersApi('owner')
    api.fetchMembers.mockRejectedValueOnce(new ApiError(500, 'down', 'internal_error'))
    renderAt(MEMBERS_PAGE, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await memberList()).toBeDefined()
  })
})

describe('inviting', () => {
  it('sends the invitation, says so, clears the form and lists them as invited', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    await invite('  Dove@Example.com ', 'editor')

    expect(await screen.findByText('Invitation sent to dove@example.com.')).toBeDefined()
    expect(api.inviteMember).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE, {
      email: 'dove@example.com',
      role: 'editor',
    })
    const form = await inviteForm()
    expect(within(form).getByLabelText<HTMLInputElement>('Email address').value).toBe('')
    const added = await row('dove@example.com')
    expect(within(added).getByText('Invited')).toBeDefined()
    expect(within(added).getByRole<HTMLSelectElement>('combobox', { name: /^Role/ }).value).toBe(
      'editor',
    )
  })

  it('offers viewer as the role unless the owner picks another', async () => {
    renderAt(MEMBERS_PAGE, membersApi('owner'))
    const form = await inviteForm()
    expect(within(form).getByRole<HTMLSelectElement>('combobox', { name: 'Role' }).value).toBe(
      'viewer',
    )
  })

  it('shows a mistyped address next to the field, without sending anything', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    await invite('not-an-address')

    const field = within(await inviteForm()).getByLabelText('Email address')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const error = document.getElementById(field.getAttribute('aria-describedby') ?? '')
    expect(error?.textContent).toBe('Enter an email address, such as name@example.com.')
    expect(api.inviteMember).not.toHaveBeenCalled()
  })

  it('shows someone already a member next to the field', async () => {
    const api = membersApi('owner', {
      inviteMember: () => Promise.reject(new ApiError(409, 'taken', 'already_member')),
    })
    renderAt(MEMBERS_PAGE, api)
    await invite(BIRCH)

    const field = within(await inviteForm()).getByLabelText('Email address')
    await waitFor(() => {
      expect(field.getAttribute('aria-invalid')).toBe('true')
    })
    const error = document.getElementById(field.getAttribute('aria-describedby') ?? '')
    expect(error?.textContent).toBe("They're already a member of this tree.")
  })

  it.each([
    [
      'the member limit',
      new ApiError(409, 'full', 'member_limit'),
      'This tree has 100 members, the most it can have.',
    ],
    [
      'the daily limit',
      new ApiError(429, 'limit', 'invitation_limit'),
      'This tree has sent 20 invitations today, the most for one day. Try again tomorrow.',
    ],
    [
      'an ended session',
      new ApiError(401, 'expired'),
      'Your session has ended. Please sign in again.',
    ],
    [
      'anything else',
      new ApiError(500, 'down', 'internal_error'),
      "We couldn't send the invitation. Please try again.",
    ],
  ])('explains %s', async (_case, error, message) => {
    renderAt(MEMBERS_PAGE, membersApi('owner', { inviteMember: () => Promise.reject(error) }))
    await invite('dove@example.com')
    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })

  it('lists someone whose email failed, and says to send it again', async () => {
    const members = sampleMembers()
    const api = membersApi('owner', { members })
    api.inviteMember.mockImplementationOnce(() => {
      members.push({
        userId: 'user-9',
        email: 'dove@example.com',
        role: 'viewer',
        status: 'invited',
      })
      return Promise.reject(new ApiError(502, 'not sent', 'email_failed'))
    })
    // The list the page reloads holds the member the API added.
    api.fetchMembers.mockImplementation(() => Promise.resolve(members.map((each) => ({ ...each }))))
    renderAt(MEMBERS_PAGE, api)
    await invite('dove@example.com')

    expect((await screen.findByRole('alert')).textContent).toBe(
      "dove@example.com was added, but the invitation email couldn't be sent. Use Resend invitation to try again.",
    )
    expect(await row('dove@example.com')).toBeDefined()
  })
})

describe('sending an invitation again', () => {
  it('is offered only to members who have not signed in yet', async () => {
    renderAt(MEMBERS_PAGE, membersApi('owner'))
    expect(
      within(await row(CEDAR)).getByRole('button', { name: /^Resend invitation/ }),
    ).toBeDefined()
    expect(
      within(await row(BIRCH)).queryByRole('button', { name: /^Resend invitation/ }),
    ).toBeNull()
  })

  it('sends it and says so', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    fireEvent.click(within(await row(CEDAR)).getByRole('button', { name: /^Resend invitation/ }))
    expect(await screen.findByText(`Invitation sent to ${CEDAR} again.`)).toBeDefined()
    expect(api.resendInvitation).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE, 'user-3')
  })

  it.each([
    [
      'the daily limit',
      new ApiError(429, 'limit', 'invitation_limit'),
      'This tree has sent 20 invitations today, the most for one day. Try again tomorrow.',
    ],
    [
      'a failed email',
      new ApiError(502, 'not sent', 'email_failed'),
      "The email couldn't be sent. Please try again.",
    ],
    [
      'someone who has signed in',
      new ApiError(409, 'joined', 'already_joined'),
      `${CEDAR} has signed in already.`,
    ],
  ])('explains %s', async (_case, error, message) => {
    renderAt(MEMBERS_PAGE, membersApi('owner', { resendInvitation: () => Promise.reject(error) }))
    fireEvent.click(within(await row(CEDAR)).getByRole('button', { name: /^Resend invitation/ }))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })
})

describe('changing a role', () => {
  it('saves the role chosen, in one request, and says so', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    fireEvent.change(within(await row(BIRCH)).getByRole('combobox', { name: /^Role/ }), {
      target: { value: 'owner' },
    })
    expect(await screen.findByText(`${BIRCH} is now an owner.`)).toBeDefined()
    expect(api.changeRole).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE, 'user-2', 'owner')
  })

  it("puts the role back and explains when the tree can't lose its last owner", async () => {
    const api = membersApi('owner', {
      changeRole: () => Promise.reject(new ApiError(409, 'last', 'last_owner')),
    })
    renderAt(MEMBERS_PAGE, api)
    const select = within(await row(ASH)).getByRole<HTMLSelectElement>('combobox', {
      name: /^Role/,
    })
    fireEvent.change(select, { target: { value: 'viewer' } })

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Ash Family needs an owner. Make someone else an owner first.',
    )
    await waitFor(() => {
      expect(select.value).toBe('owner')
    })
  })

  it('explains an owner who is no longer one', async () => {
    renderAt(
      MEMBERS_PAGE,
      membersApi('owner', {
        changeRole: () => Promise.reject(new ApiError(403, 'no', 'forbidden')),
      }),
    )
    fireEvent.change(within(await row(BIRCH)).getByRole('combobox', { name: /^Role/ }), {
      target: { value: 'viewer' },
    })
    expect((await screen.findByRole('alert')).textContent).toBe(
      "You're no longer an owner of this tree.",
    )
  })
})

describe('removing a member', () => {
  it('is offered for everyone but yourself', async () => {
    renderAt(MEMBERS_PAGE, membersApi('owner'))
    expect(within(await row(BIRCH)).getByRole('button', { name: /^Remove/ })).toBeDefined()
    expect(within(await row(ASH)).queryByRole('button', { name: /^Remove/ })).toBeNull()
  })

  it('asks first, saying their account goes if they are in no other tree', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    fireEvent.click(within(await row(BIRCH)).getByRole('button', { name: /^Remove/ }))

    const dialog = await screen.findByRole('dialog', { name: `Remove ${BIRCH} from Ash Family?` })
    expect(dialog.textContent).toContain("They'll no longer see Ash Family or anything in it.")
    expect(dialog.textContent).toContain(
      "If they aren't a member of any other tree, their account is deleted too.",
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(api.removeMember).not.toHaveBeenCalled()
  })

  it('removes them once confirmed, and says so', async () => {
    const api = membersApi('owner')
    renderAt(MEMBERS_PAGE, api)
    fireEvent.click(within(await row(BIRCH)).getByRole('button', { name: /^Remove/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: `Remove ${BIRCH}` }))

    expect(await screen.findByText(`${BIRCH} has been removed.`)).toBeDefined()
    expect(api.removeMember).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE, 'user-2')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(async () => {
      expect(within(await memberList()).getAllByRole('listitem')).toHaveLength(3)
    })
  })

  it('names a member with no email by what the list shows', async () => {
    renderAt(MEMBERS_PAGE, membersApi('owner'))
    fireEvent.click(within(await row('No email recorded')).getByRole('button', { name: /^Remove/ }))
    expect(
      await screen.findByRole('dialog', { name: 'Remove this member from Ash Family?' }),
    ).toBeDefined()
  })

  it('explains a refusal in the dialog', async () => {
    renderAt(
      MEMBERS_PAGE,
      membersApi('owner', {
        removeMember: () => Promise.reject(new ApiError(403, 'no', 'forbidden')),
      }),
    )
    fireEvent.click(within(await row(BIRCH)).getByRole('button', { name: /^Remove/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: `Remove ${BIRCH}` }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      "You're no longer an owner of this tree.",
    )
  })
})

describe('leaving a tree', () => {
  async function openLeave() {
    fireEvent.click(within(await openMenu()).getByRole('button', { name: 'Leave this tree' }))
    return screen.findByRole('dialog', { name: 'Leave Ash Family?' })
  }

  // An owner may leave while another owner stays.
  const withAnotherOwner = sampleMembers().map((member) =>
    member.email === BIRCH ? { ...member, role: 'owner' as const } : member,
  )

  it.each(['owner', 'editor', 'viewer'] as const)(
    'lets the %s leave, then lands on their other trees and says so',
    async (role) => {
      const api = membersApi(role, { members: withAnotherOwner })
      const { history } = renderAt(`/trees/${TREE}`, api)
      const dialog = await openLeave()
      expect(dialog.textContent).toContain("You'll no longer see Ash Family or anything in it.")
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Leave Ash Family' }))

      expect(await screen.findByText("You've left Ash Family.")).toBeDefined()
      expect(history.location.pathname).toBe('/')
      expect(api.leaveTree).toHaveBeenCalledExactlyOnceWith(TOKEN, TREE)
      await waitFor(() => {
        expect(screen.queryByRole('link', { name: /Ash Family/ })).toBeNull()
      })
      expect(screen.getByRole('link', { name: /Birch Family/ })).toBeDefined()
      // Only an owner may list the members, to check they aren't the last owner.
      expect(api.fetchMembers).toHaveBeenCalledTimes(role === 'owner' ? 1 : 0)
    },
  )

  it('warns that leaving their only tree deletes their account, then signs them out', async () => {
    const api = membersApi('viewer', { onlyTree: true })
    const { auth } = renderAt(`/trees/${TREE}`, api)
    const dialog = await openLeave()
    expect(dialog.textContent).toContain(
      "It's the only tree you're in, so your account will be deleted and you'll be signed out.",
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave Ash Family' }))
    await waitFor(() => {
      expect(auth.signOut).toHaveBeenCalledOnce()
    })
    expect(api.leaveTree).toHaveBeenCalledOnce()
  })

  it('tells the last owner why they cannot leave, and where to make another owner', async () => {
    const api = membersApi('owner')
    const { history } = renderAt(`/trees/${TREE}`, api)
    const dialog = await openLeave()
    expect(
      await within(dialog).findByText(
        "You're the only owner of Ash Family. Make someone else an owner on the Members page before you leave.",
      ),
    ).toBeDefined()
    expect(within(dialog).queryByRole('button', { name: 'Leave Ash Family' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('link', { name: 'Members page' }))
    await waitFor(() => {
      expect(history.location.pathname).toBe(MEMBERS_PAGE)
    })
  })

  it('tells the only member that leaving means deleting the tree', async () => {
    const api = membersApi('owner', { members: [sampleMembers()[0] as Member] })
    renderAt(`/trees/${TREE}`, api)
    const dialog = await openLeave()
    expect(
      await within(dialog).findByText(
        "You're the only member of Ash Family. To leave it, delete the tree from Manage this tree.",
      ),
    ).toBeDefined()
    expect(within(dialog).queryByRole('button', { name: 'Leave Ash Family' })).toBeNull()
  })

  it('explains when another owner left first, so this one is now the last', async () => {
    const api = membersApi('owner', {
      members: withAnotherOwner,
      leaveTree: () => Promise.reject(new ApiError(409, 'last', 'last_owner')),
    })
    renderAt(`/trees/${TREE}`, api)
    const dialog = await openLeave()
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Leave Ash Family' }))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      "You're now the only owner of Ash Family, so you can't leave. Make someone else an owner first.",
    )
  })

  it('stays put when cancelled', async () => {
    const api = membersApi('editor')
    renderAt(`/trees/${TREE}`, api)
    const dialog = await openLeave()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(api.leaveTree).not.toHaveBeenCalled()
  })
})
