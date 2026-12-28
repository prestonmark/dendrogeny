import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { adminApi } from '../testing/admin.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// One tree's page for the admin (#125): its members, as an owner manages them, and deleting
// it once its name is typed. Never its family data. Made-up addresses and trees.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN = 'access-token-1'
const ASH_PAGE = '/admin/trees/tree-a'

/**
 * A control's name, visible words then words only screen readers get, such as "Role for …".
 * jsdom drops the space before the hidden words, which browsers keep.
 */
const named = (visible: string, hidden: string) =>
  new RegExp(`^${visible}\\s*${hidden.replace(/[.]/g, '\\.')}$`)

async function members() {
  return within(await screen.findByRole('list', { name: 'Members of Ash Family' }))
}

describe('what it shows', () => {
  it('shows the tree, when it was made, and its members with roles and statuses', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Ash Family' })).toBeDefined()
    expect(screen.getByText('Created December 27, 2026')).toBeDefined()
    const list = await members()
    const rows = list.getAllByRole('listitem')
    expect(rows.map((row) => within(row).getAllByRole('paragraph')[0]?.textContent)).toEqual([
      'ash@example.com',
      'Birch@Example.com',
    ])
    expect(within(rows[1] as HTMLElement).getByText('Invited')).toBeDefined()
    expect(
      list.getByRole<HTMLSelectElement>('combobox', { name: named('Role', 'for ash@example.com') })
        .value,
    ).toBe('owner')
    expect(screen.getByRole('heading', { level: 2, name: '2 members' })).toBeDefined()
    expect(api.fetchAdminTree).toHaveBeenCalledWith(TOKEN, 'tree-a')
  })

  it("links each member to their account's page", async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    const list = await members()
    expect(list.getByRole('link', { name: 'Birch@Example.com' }).getAttribute('href')).toBe(
      '/admin/users/user-birch',
    )
  })

  it('names the page without the tree, since history is kept on disk', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    await screen.findByRole('heading', { level: 1, name: 'Ash Family' })
    expect(document.title).toBe('Tree · Example Family Tree')
  })

  it('says when there is no such tree', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees/tree-gone', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Tree not found' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'All trees' }).getAttribute('href')).toBe(
      '/admin/trees',
    )
  })

  it('leads back to all trees', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    expect((await screen.findByRole('link', { name: 'All trees' })).getAttribute('href')).toBe(
      '/admin/trees',
    )
  })
})

describe("managing the tree's members", () => {
  it('invites someone through the admin routes, and lists them', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    await members()
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'fern@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'editor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }))

    expect(await screen.findByText('Invitation sent to fern@example.com.')).toBeDefined()
    expect(api.inviteMember).toHaveBeenCalledWith(
      TOKEN,
      'tree-a',
      { email: 'fern@example.com', role: 'editor' },
      'admin',
    )
    expect(await screen.findByRole('link', { name: 'fern@example.com' })).toBeDefined()
  })

  it("changes a member's role", async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    const list = await members()
    fireEvent.change(list.getByRole('combobox', { name: named('Role', 'for Birch@Example.com') }), {
      target: { value: 'editor' },
    })
    expect(await screen.findByText('Birch@Example.com is now an editor.')).toBeDefined()
    expect(api.changeRole).toHaveBeenCalledWith(TOKEN, 'tree-a', 'user-birch', 'editor', 'admin')
  })

  it('says a tree must keep an owner', async () => {
    const { api } = adminApi({
      changeRole: () => Promise.reject(new ApiError(409, 'last owner', 'last_owner')),
    })
    renderApp(ASH_PAGE, api)
    const list = await members()
    fireEvent.change(list.getByRole('combobox', { name: named('Role', 'for ash@example.com') }), {
      target: { value: 'viewer' },
    })
    expect(
      await screen.findByText('Ash Family needs an owner. Make someone else an owner first.'),
    ).toBeDefined()
  })

  it('sends an invitation again', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    const list = await members()
    fireEvent.click(
      list.getByRole('button', { name: named('Resend invitation', 'to Birch@Example.com') }),
    )
    expect(await screen.findByText('Invitation sent to Birch@Example.com again.')).toBeDefined()
    expect(api.resendInvitation).toHaveBeenCalledWith(TOKEN, 'tree-a', 'user-birch', 'admin')
  })

  it('removes a member once the admin confirms', async () => {
    const { api } = adminApi()
    renderApp(ASH_PAGE, api)
    const list = await members()
    fireEvent.click(list.getByRole('button', { name: named('Remove', 'Birch@Example.com') }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Birch@Example.com' }))
    expect(await screen.findByText('Birch@Example.com has been removed.')).toBeDefined()
    expect(api.removeMember).toHaveBeenCalledWith(TOKEN, 'tree-a', 'user-birch', 'admin')
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Birch@Example.com' })).toBeNull()
    })
  })

  it("says so when the API no longer takes them as the site's admin", async () => {
    const { api } = adminApi({
      changeRole: () => Promise.reject(new ApiError(403, 'forbidden', 'forbidden')),
    })
    renderApp(ASH_PAGE, api)
    const list = await members()
    fireEvent.change(list.getByRole('combobox', { name: named('Role', 'for Birch@Example.com') }), {
      target: { value: 'editor' },
    })
    expect(await screen.findByText("You're no longer the site's admin.")).toBeDefined()
  })
})

describe('deleting the tree', () => {
  it('deletes it once its exact name is typed, follows the deletion, then lists the trees', async () => {
    const { api } = adminApi()
    const { history } = renderApp(ASH_PAGE, api)
    const field = await screen.findByLabelText("Type the tree's name, Ash Family, to confirm")
    const button = screen.getByRole('button', { name: 'Delete the tree' })
    fireEvent.change(field, { target: { value: 'ash family' } })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.change(field, { target: { value: 'Ash Family' } })
    fireEvent.click(button)

    expect(await screen.findByText('Ash Family has been deleted.')).toBeDefined()
    expect(api.startAdminTreeDeletion).toHaveBeenCalledWith(TOKEN, 'tree-a', 'Ash Family')
    expect(api.fetchDeletion).toHaveBeenCalledWith(TOKEN, 'tree-a', 'deletion-1')
    expect(api.startDeletion).not.toHaveBeenCalled()
    expect(history.location.pathname).toBe('/admin/trees')
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Ash Family' })).toBeNull()
    })
  })

  it("never says the tree can't go because it's someone's only one", async () => {
    const { api } = adminApi()
    renderApp('/admin/trees/tree-c', api)
    expect(await screen.findByRole('button', { name: 'Delete the tree' })).toBeDefined()
    expect(screen.queryByText(/only tree you own/)).toBeNull()
  })

  it('explains a busy tree', async () => {
    const { api } = adminApi({
      startAdminTreeDeletion: () => Promise.reject(new ApiError(409, 'busy', 'import_in_progress')),
    })
    renderApp(ASH_PAGE, api)
    fireEvent.change(await screen.findByLabelText("Type the tree's name, Ash Family, to confirm"), {
      target: { value: 'Ash Family' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Delete the tree' }))
    expect(
      await screen.findByText('An import is running. Wait for it to finish, then delete the tree.'),
    ).toBeDefined()
  })
})
