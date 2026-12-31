import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { adminApi } from '../testing/admin.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// One account's page for the admin (#125): status and trees, turning sign-in off and on, and
// deleting it once its email is typed. Made-up addresses and trees.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN = 'access-token-1'

function section(name: string) {
  return within(screen.getByRole('region', { name }))
}

async function openDialog(button: string) {
  fireEvent.click(await screen.findByRole('button', { name: button }))
  return within(await screen.findByRole('dialog'))
}

describe('what it shows', () => {
  it("shows the account's email, status, creation date and trees", async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'ash@example.com' })).toBeDefined()
    expect(screen.getByText('Status: Joined')).toBeDefined()
    expect(screen.getByText('Account created December 27, 2026')).toBeDefined()
    const trees = within(screen.getByRole('list', { name: "Trees they're in" }))
    expect(trees.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Ash Family · Owner',
      'Birch Family · Viewer',
    ])
    expect(trees.getByRole('link', { name: 'Ash Family' }).getAttribute('href')).toBe(
      '/admin/trees/tree-a',
    )
  })

  it('names the page without the email, since history is kept on disk', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    await screen.findByRole('heading', { level: 1, name: 'ash@example.com' })
    expect(document.title).toBe('User · Example Family Tree')
  })

  it('says when an account is in no tree, or has no email', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-cedar', api)
    expect(await screen.findByText('In no tree.')).toBeDefined()
    cleanup()
    renderApp('/admin/users/user-dune', api)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Account with no email' }),
    ).toBeDefined()
  })

  it('says when there is no such account', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-gone', api)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Account not found' }),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'All users' }).getAttribute('href')).toBe(
      '/admin/users',
    )
  })

  it('leads back to all users', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    expect((await screen.findByRole('link', { name: 'All users' })).getAttribute('href')).toBe(
      '/admin/users',
    )
  })

  it("offers nothing to change on the admin's own account", async () => {
    const { api } = adminApi()
    renderApp('/admin/users/admin-1', api)
    expect(
      await screen.findByText(
        "This is your own account. You can't turn off its sign-in or delete it here.",
      ),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Turn sign-in off' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete user' })).toBeNull()
    expect(api.fetchUserDeletion).not.toHaveBeenCalled()
  })
})

describe('turning sign-in off and on', () => {
  it('turns sign-in off once the admin confirms, then shows it off', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    const dialog = await openDialog('Turn sign-in off')
    expect(
      dialog.getByRole('heading', { name: 'Turn off sign-in for ash@example.com?' }),
    ).toBeDefined()
    expect(
      dialog.getByText(
        "They're signed out everywhere at once, and can't sign in until you turn it back on.",
      ),
    ).toBeDefined()
    fireEvent.click(dialog.getByRole('button', { name: 'Turn sign-in off' }))

    expect(await screen.findByText('Sign-in is off for ash@example.com.')).toBeDefined()
    expect(api.setSignIn).toHaveBeenCalledWith(TOKEN, 'user-ash', false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Status: Sign-in off')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Turn sign-in on' })).toBeDefined()
  })

  it('changes nothing when the admin cancels', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    const dialog = await openDialog('Turn sign-in off')
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.setSignIn).not.toHaveBeenCalled()
  })

  it('turns sign-in back on at once', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-cedar', api)
    expect(
      await screen.findByText("Sign-in is off: they can't sign in or use the site."),
    ).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Turn sign-in on' }))
    expect(await screen.findByText('Sign-in is on again for cedar@example.com.')).toBeDefined()
    expect(api.setSignIn).toHaveBeenCalledWith(TOKEN, 'user-cedar', true)
    expect(screen.getByRole('button', { name: 'Turn sign-in off' })).toBeDefined()
  })

  it('explains that an admin account must go through the script', async () => {
    const { api } = adminApi({
      setSignIn: () => Promise.reject(new ApiError(409, 'admin', 'admin_account')),
    })
    renderApp('/admin/users/user-ash', api)
    const dialog = await openDialog('Turn sign-in off')
    fireEvent.click(dialog.getByRole('button', { name: 'Turn sign-in off' }))
    expect(
      await dialog.findByText(
        'ash@example.com is an admin. Remove them from the admins group with the pnpm admin script first.',
      ),
    ).toBeDefined()
  })
})

describe('deleting the account', () => {
  it('tells the admin to hand over a tree its only owner leaves behind', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-ash', api)
    const deleting = await waitFor(() => section('Delete user'))
    expect(
      await deleting.findByText(
        'ash@example.com is the only owner of a tree with other members. Make someone else an owner first, or remove the other members.',
      ),
    ).toBeDefined()
    expect(deleting.getByRole('link', { name: 'Members of Ash Family' }).getAttribute('href')).toBe(
      '/admin/trees/tree-a',
    )
    expect(deleting.queryByRole('button', { name: 'Delete user' })).toBeNull()
  })

  it('deletes the account once its email is typed, in any case, then lists the users', async () => {
    const { api } = adminApi()
    const { history } = renderApp('/admin/users/user-birch', api)
    const dialog = await openDialog('Delete user')
    expect(dialog.getByRole('heading', { name: 'Delete Birch@Example.com?' })).toBeDefined()
    expect(
      within(dialog.getByRole('list', { name: "Trees they'll leave" }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Ash Family'])

    const confirm = dialog.getByRole('button', { name: 'Delete user' })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    const email = dialog.getByLabelText('Type their email, Birch@Example.com, to confirm')
    fireEvent.change(email, { target: { value: 'birch@example' } })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.change(email, { target: { value: ' birch@example.com ' } })
    expect(confirm.hasAttribute('disabled')).toBe(false)
    fireEvent.click(confirm)

    expect(await screen.findByText('Birch@Example.com has been deleted.')).toBeDefined()
    expect(api.deleteUser).toHaveBeenCalledWith(TOKEN, 'user-birch', [])
    expect(history.location.pathname).toBe('/admin/users')
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeDefined()
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Birch@Example.com' })).toBeNull()
    })
  })

  it('needs each tree deleted with it named, and the user ID of an account with no email', async () => {
    const { api } = adminApi()
    renderApp('/admin/users/user-dune', api)
    const dialog = await openDialog('Delete user')
    const confirm = dialog.getByRole('button', { name: 'Delete user' })
    fireEvent.change(dialog.getByLabelText('Type their user ID, user-dune, to confirm'), {
      target: { value: 'user-dune' },
    })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    // Exactly the name, as the API checks.
    const tree = dialog.getByLabelText('Type Cedar Grove to delete it')
    fireEvent.change(tree, { target: { value: 'cedar grove' } })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.change(tree, { target: { value: 'Cedar Grove' } })
    fireEvent.click(confirm)

    expect(await screen.findByText('The account has been deleted.')).toBeDefined()
    expect(api.deleteUser).toHaveBeenCalledWith(TOKEN, 'user-dune', [
      { treeId: 'tree-c', name: 'Cedar Grove' },
    ])
  })

  it.each(['last_owner', 'confirmation_mismatch'])(
    'checks the trees again when they changed since the page loaded (%s)',
    async (code) => {
      const { api } = adminApi({
        deleteUser: () => Promise.reject(new ApiError(409, 'changed', code)),
      })
      renderApp('/admin/users/user-birch', api)
      const dialog = await openDialog('Delete user')
      fireEvent.change(dialog.getByLabelText('Type their email, Birch@Example.com, to confirm'), {
        target: { value: 'birch@example.com' },
      })
      fireEvent.click(dialog.getByRole('button', { name: 'Delete user' }))
      expect(
        await screen.findByText(
          'Their trees have changed since this page loaded. Check them again below.',
        ),
      ).toBeDefined()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(api.fetchUserDeletion).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    [
      'import_in_progress',
      'A tree that would be deleted is busy with an import or clear. Try again once it has finished.',
    ],
    [
      'clone_in_progress',
      'A tree that would be deleted is still being copied. Try again once it has finished.',
    ],
    [
      'admin_account',
      'Birch@Example.com is an admin. Remove them from the admins group with the pnpm admin script first.',
    ],
  ])('explains a refusal (%s), keeping the dialog open', async (code, words) => {
    const { api } = adminApi({
      deleteUser: () => Promise.reject(new ApiError(409, 'refused', code)),
    })
    renderApp('/admin/users/user-birch', api)
    const dialog = await openDialog('Delete user')
    fireEvent.change(dialog.getByLabelText('Type their email, Birch@Example.com, to confirm'), {
      target: { value: 'birch@example.com' },
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Delete user' }))
    expect(await dialog.findByText(words)).toBeDefined()
    expect(screen.getByRole('dialog')).toBeDefined()
  })
})
