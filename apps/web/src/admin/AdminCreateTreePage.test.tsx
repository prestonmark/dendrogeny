import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { adminApi } from '../testing/admin.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Creating a tree for someone (#125), new to the site or not, who is invited as its owner.
// Made-up addresses and trees.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN = 'access-token-1'

async function fill(name: string, email: string) {
  fireEvent.change(await screen.findByLabelText('Tree name'), { target: { value: name } })
  fireEvent.change(screen.getByLabelText("Owner's email"), { target: { value: email } })
  fireEvent.click(screen.getByRole('button', { name: 'Create the tree' }))
}

describe('Create a tree', () => {
  it('creates the tree with the owner invited, then opens its page', async () => {
    const { api } = adminApi()
    const { history } = renderApp('/admin/trees/new', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Create a tree' })).toBeDefined()
    expect(document.title).toBe('Create a tree · Example Family Tree')
    await fill('  Juniper Family ', ' Juniper@Example.com ')

    expect(
      await screen.findByText(
        'Juniper Family is ready. An invitation has gone to juniper@example.com.',
      ),
    ).toBeDefined()
    expect(api.createAdminTree).toHaveBeenCalledWith(TOKEN, {
      name: 'Juniper Family',
      ownerEmail: 'juniper@example.com',
    })
    expect(history.location.pathname).toBe('/admin/trees/tree-4')
    expect(await screen.findByRole('heading', { level: 1, name: 'Juniper Family' })).toBeDefined()
  })

  it.each([
    ['no name', '  ', 'juniper@example.com', 'Tree name', 'Give the tree a name.'],
    [
      'a name too long',
      'x'.repeat(101),
      'juniper@example.com',
      'Tree name',
      'Keep the name to 100 characters or fewer.',
    ],
    [
      'a name with a web address (#144)',
      'https://example.com family',
      'juniper@example.com',
      'Tree name',
      "Tree names can't contain web addresses.",
    ],
    [
      'an address that is not one',
      'Juniper Family',
      'juniper',
      "Owner's email",
      'Enter an email address, such as name@example.com.',
    ],
  ])('explains %s beside its field, sending nothing', async (_case, name, email, label, words) => {
    const { api } = adminApi()
    renderApp('/admin/trees/new', api)
    await fill(name, email)
    const field = screen.getByLabelText(label)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      words,
    )
    expect(api.createAdminTree).not.toHaveBeenCalled()
  })

  it('explains an owner who already owns as many trees as anyone can', async () => {
    const { api } = adminApi({
      createAdminTree: () => Promise.reject(new ApiError(409, 'limit', 'tree_limit')),
    })
    renderApp('/admin/trees/new', api)
    await fill('Juniper Family', 'juniper@example.com')
    expect(
      await screen.findByText(
        'juniper@example.com already owns 20 trees, the most anyone can. They can delete one to make room.',
      ),
    ).toBeDefined()
  })

  it("says the tree was made though its invitation couldn't be sent", async () => {
    const { api } = adminApi({
      createAdminTree: () => Promise.reject(new ApiError(502, 'email', 'email_failed')),
    })
    renderApp('/admin/trees/new', api)
    await fill('Juniper Family', 'juniper@example.com')
    expect(
      await screen.findByText(
        "Juniper Family was created, but the invitation email couldn't be sent. Find it in the list of trees and use Resend invitation.",
      ),
    ).toBeDefined()
    expect(screen.getByRole('link', { name: 'All trees' }).getAttribute('href')).toBe(
      '/admin/trees',
    )
  })

  it('leads back to all trees', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees/new', api)
    expect((await screen.findByRole('link', { name: 'All trees' })).getAttribute('href')).toBe(
      '/admin/trees',
    )
  })
})
