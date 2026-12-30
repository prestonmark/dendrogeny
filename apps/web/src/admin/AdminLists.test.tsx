import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { adminApi } from '../testing/admin.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// The admin's lists of users and trees (#125): every page loaded, then searched in the
// browser. Made-up addresses and trees.

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The list's items, each as its text. */
async function rows(name: string) {
  const list = await screen.findByRole('list', { name })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent)
}

describe('Users', () => {
  it('loads every page of accounts and lists them by email, with status and trees', async () => {
    const { api } = adminApi()
    renderApp('/admin/users', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeDefined()
    await waitFor(async () => {
      expect(await rows('Users')).toEqual([
        'admin@example.comJoined · No trees',
        'ash@example.comJoined · 2 trees',
        'Birch@Example.comInvited · 1 tree',
        'cedar@example.comSign-in off · No trees',
        'elm@example.comJoined · 1 tree',
        'No email recordedJoined · 1 tree',
      ])
    })
    expect(api.fetchAdminUsers.mock.calls.map(([, cursor]) => cursor)).toEqual([
      undefined,
      '2',
      '4',
    ])
    expect(screen.getByText('6 users')).toBeDefined()
    expect(document.title).toBe('Users · Example Family Tree')
  })

  it('links each account to its page by user ID, even one with no email', async () => {
    const { api } = adminApi()
    renderApp('/admin/users', api)
    const ash = await screen.findByRole('link', { name: 'ash@example.com' })
    expect(ash.getAttribute('href')).toBe('/admin/users/user-ash')
    expect(screen.getByRole('link', { name: 'No email recorded' }).getAttribute('href')).toBe(
      '/admin/users/user-dune',
    )
  })

  it('searches by any part of the email, ignoring case', async () => {
    const { api } = adminApi()
    renderApp('/admin/users', api)
    await screen.findByText('6 users')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search users by email' }), {
      target: { value: ' BIRCH@ ' },
    })
    expect(await rows('Users')).toEqual(['Birch@Example.comInvited · 1 tree'])
    expect(screen.getByText('1 of 6 users')).toBeDefined()
  })

  it('says when no account matches', async () => {
    const { api } = adminApi()
    renderApp('/admin/users', api)
    await screen.findByText('6 users')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search users by email' }), {
      target: { value: 'nobody' },
    })
    expect(await screen.findByText('No users match your search.')).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Users' })).toBeNull()
  })

  it('offers to try again when a page fails to load', async () => {
    const { api: working } = adminApi()
    let failed = false
    const { api } = adminApi({
      fetchAdminUsers: (token, cursor) => {
        if (failed) return working.fetchAdminUsers(token, cursor)
        failed = true
        return Promise.reject(new ApiError(500, 'failed'))
      },
    })
    renderApp('/admin/users', api)
    expect(await screen.findByText("We couldn't load the users.")).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'ash@example.com' })).toBeDefined()
  })

  it('has no link back to an admin home page, which has gone: the Admin menu leads here (#172)', async () => {
    const { api } = adminApi()
    renderApp('/admin/users', api)
    await screen.findByRole('link', { name: 'ash@example.com' })
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
  })
})

describe('Trees', () => {
  it('loads every page of trees and lists them by name, with owners and member counts', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Trees' })).toBeDefined()
    await waitFor(async () => {
      expect(await rows('Trees')).toEqual([
        'Ash FamilyOwner: ash@example.com · 2 members',
        'Birch FamilyOwner: elm@example.com · 2 members',
        'Cedar GroveOwner: no email recorded · 1 member',
      ])
    })
    expect(api.fetchAdminTrees.mock.calls.map(([, cursor]) => cursor)).toEqual([undefined, '2'])
    expect(screen.getByText('3 trees')).toBeDefined()
    expect(document.title).toBe('Trees · Example Family Tree')
  })

  it('names every owner of a tree with several', async () => {
    const { api, trees } = adminApi()
    const ash = trees.find((tree) => tree.treeId === 'tree-a')
    if (!ash) throw new Error('No Ash Family')
    ash.owners.push({ userId: 'user-birch', email: 'Birch@Example.com' })
    renderApp('/admin/trees', api)
    await waitFor(async () => {
      expect(await rows('Trees')).toContain(
        'Ash FamilyOwners: ash@example.com, Birch@Example.com · 2 members',
      )
    })
  })

  it('links each tree to its page by tree ID', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees', api)
    expect((await screen.findByRole('link', { name: 'Cedar Grove' })).getAttribute('href')).toBe(
      '/admin/trees/tree-c',
    )
  })

  it('searches by any part of the name, ignoring case', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees', api)
    await screen.findByText('3 trees')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search trees by name' }), {
      target: { value: 'FAMILY' },
    })
    expect(await rows('Trees')).toEqual([
      'Ash FamilyOwner: ash@example.com · 2 members',
      'Birch FamilyOwner: elm@example.com · 2 members',
    ])
    expect(screen.getByText('2 of 3 trees')).toBeDefined()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search trees by name' }), {
      target: { value: 'oak' },
    })
    expect(await screen.findByText('No trees match your search.')).toBeDefined()
  })

  it('leads to creating a tree', async () => {
    const { api } = adminApi()
    renderApp('/admin/trees', api)
    expect((await screen.findByRole('link', { name: 'Create a tree' })).getAttribute('href')).toBe(
      '/admin/trees/new',
    )
  })

  it('offers to try again when a page fails to load', async () => {
    const { api } = adminApi({ fetchAdminTrees: () => Promise.reject(new ApiError(500, 'failed')) })
    renderApp('/admin/trees', api)
    expect(await screen.findByText("We couldn't load the trees.")).toBeDefined()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
  })
})
