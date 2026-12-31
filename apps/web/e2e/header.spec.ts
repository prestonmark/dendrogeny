import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, heading, openMenu, signInAs, signInAsUser, TREE } from './fixtures.ts'

// The header's menus (#172): Tree inside a tree, an Admin menu for the site's admin, and the
// profile button with your initials. The local users have no display name, so the button
// shows their email's first letter.

const WIDTHS = [1280, 360] as const

/** The header stays one line high, and the page never scrolls sideways. */
async function expectOneLine(page: Page) {
  const banner = await page.getByRole('banner').boundingBox()
  expect(banner?.height ?? 0).toBeLessThanOrEqual(64)
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
}

const profile = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: 'Your account', exact: true })

test('a viewer has a Tree menu and a profile menu, on one line on a phone and a desktop', async ({
  page,
}) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(heading(page, 'Family tree')).toBeVisible()
  await expect(profile(page)).toHaveText(/^L/)
  await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0)

  for (const width of WIDTHS) {
    await test.step(`at ${String(width)} pixels`, async () => {
      // Opened at each width, as for the owner below: narrowing a drawn tree leaves boxes cut
      // off at the edge, which axe misreads as a name that doesn't match its text.
      await page.setViewportSize({ width, height: 780 })
      await page.goto(`/trees/${TREE.treeId}`)
      await expect(heading(page, 'Family tree')).toBeVisible()
      await expectOneLine(page)
      await expectAccessible(page)

      // The open menu is checked on its own: at some widths its edge cuts across the view
      // switch and Options below it, which axe counts as targets too small to tap (#193).
      const tree = await openMenu(page, 'Tree')
      await expect(tree.getByRole('link', { name: 'Download as GEDCOM' })).toBeVisible()
      await expect(tree.getByRole('button', { name: 'Leave this tree' })).toBeVisible()
      await expect(tree.getByRole('link', { name: 'Manage this tree' })).toHaveCount(0)
      await expectAccessible(page, { include: 'ul[aria-label="Tree"]' })

      const account = await openMenu(page, 'Your account')
      await expect(page.getByRole('list', { name: 'Tree', exact: true })).toBeHidden()
      await expect(account.getByRole('listitem')).toHaveText([
        'Signed in as local-viewer@example.com',
        'Your account',
        'Add a passkey',
        'Help',
        'About',
        'Sign out',
      ])
      const box = await account.boundingBox()
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
      await expectAccessible(page)

      await page.keyboard.press('Escape')
      await expect(account).toBeHidden()
      await expect(profile(page)).toBeFocused()
    })
  }
})

test("an owner's Tree menu holds Manage, Members, Clone this tree and Create a tree", async ({
  page,
}) => {
  await signInAs(page, 'owner')

  for (const width of WIDTHS) {
    await test.step(`at ${String(width)} pixels`, async () => {
      // Opened at each width: narrowing a drawn tree leaves boxes cut off at the edge, which
      // axe misreads as a name that doesn't match its text.
      await page.setViewportSize({ width, height: 780 })
      await page.goto(`/trees/${TREE.treeId}`)
      await expect(heading(page, 'Family tree')).toBeVisible()
      await expectOneLine(page)
      const tree = await openMenu(page, 'Tree')
      for (const name of ['Manage this tree', 'Members', 'Clone this tree', 'Create a tree']) {
        await expect(tree.getByRole('link', { name, exact: true })).toBeVisible()
      }
      await expect(tree.getByRole('button', { name: 'Leave this tree' })).toBeVisible()
      await expectAccessible(page)

      // A click outside closes it: the page's top left corner, which the menu never covers.
      await page.getByRole('main').click({ position: { x: 4, y: 4 } })
      await expect(tree).toBeHidden()
    })
  }
})

test('the admin has an Admin menu on a desktop, and the same links in the profile menu on a phone', async ({
  page,
}) => {
  await signInAsUser(page, 'local-admin')
  await page.goto('/')
  await expect(
    page.getByText("You're the site's admin, and not a member of any tree."),
  ).toBeVisible()
  const adminButton = page.getByRole('banner').getByRole('button', { name: 'Admin', exact: true })
  const links = ['Users', 'Trees', 'Create a tree for someone']

  await test.step('on a desktop, the Admin menu', async () => {
    await page.setViewportSize({ width: 1280, height: 780 })
    await expectOneLine(page)
    await expect(adminButton).toBeVisible()
    const admin = await openMenu(page, 'Admin')
    await expect(admin.getByRole('link')).toHaveText(links)
    await expectAccessible(page)
    const account = await openMenu(page, 'Your account')
    await expect(admin).toBeHidden()
    await expect(account.getByRole('list', { name: 'Admin', exact: true })).toBeHidden()
    await page.keyboard.press('Escape')
  })

  await test.step('on a phone, a group in the profile menu', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    await expectOneLine(page)
    await expect(adminButton).toBeHidden()
    const group = await openMenu(page, 'Admin')
    await expect(group.getByRole('link')).toHaveText(links)
    await expectAccessible(page)
    await group.getByRole('link', { name: 'Trees' }).click()
    await expect(heading(page, 'Trees')).toBeVisible()
  })

  await test.step('/admin opens Users', async () => {
    await page.goto('/admin')
    await expect(heading(page, 'Users')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/admin/users')
  })
})
