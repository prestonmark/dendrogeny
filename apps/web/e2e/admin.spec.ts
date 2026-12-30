import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, heading, openMenu, signInAs, signInAsUser, TREE } from './fixtures.ts'

// The system admin (ADR 0012, #122, #125). The local server's admin, local-admin, is in the
// admins group and in no tree. Each run makes its own tree and people, so the phone and
// desktop runs don't meet.

test('the admin reaches Users from the Admin menu, but not a tree they are not a member of', async ({
  page,
}) => {
  await signInAsUser(page, 'local-admin')
  await page.goto('/')

  await test.step('the Admin menu leads to Users', async () => {
    await expect(
      page.getByText("You're the site's admin, and not a member of any tree."),
    ).toBeVisible()
    await (await openMenu(page, 'Admin')).getByRole('link', { name: 'Users' }).click()
    await expect(heading(page, 'Users')).toBeVisible()
    await expectAccessible(page)
  })

  await test.step("the sample tree's page stays closed", async () => {
    await page.goto(`/trees/${TREE.treeId}`)
    await expect(heading(page, 'Tree not found')).toBeVisible()
  })
})

/** Types into the dialog's field and presses its button. */
async function confirmInDialog(page: Page, label: string, value: string, button: string) {
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(label).fill(value)
  await dialog.getByRole('button', { name: button }).click()
}

test('the admin sets up a tree for someone, manages its members and accounts, then deletes it', async ({
  page,
}) => {
  const suffix = randomUUID().slice(0, 8)
  const treeName = `Juniper ${suffix}`
  const owner = `juniper-${suffix}@example.com`
  const relative = `fern-${suffix}@example.com`
  await signInAsUser(page, 'local-admin')
  await page.goto('/admin')
  await expect(heading(page, 'Users')).toBeVisible()

  await test.step('creates a tree for a new owner', async () => {
    await (
      await openMenu(page, 'Admin')
    )
      .getByRole('link', { name: 'Create a tree for someone' })
      .click()
    await expect(heading(page, 'Create a tree')).toBeVisible()
    await expectAccessible(page)
    await page.getByLabel('Tree name').fill(treeName)
    await page.getByLabel("Owner's email").fill(owner)
    await page.getByRole('button', { name: 'Create the tree' }).click()
    await expect(heading(page, treeName)).toBeVisible()
    await expect(page.getByText(`An invitation has gone to ${owner}.`)).toBeVisible()
    await expect(page.getByRole('link', { name: owner })).toBeVisible()
  })

  await test.step('invites a relative and changes their role', async () => {
    await page.getByLabel('Email address').fill(relative)
    await page.getByLabel('Role', { exact: true }).selectOption('viewer')
    await page.getByRole('button', { name: 'Send invitation', exact: true }).click()
    await expect(page.getByText(`Invitation sent to ${relative}.`)).toBeVisible()
    await page.getByLabel(`Role for ${relative}`).selectOption('editor')
    await expect(page.getByText(`${relative} is now an editor.`)).toBeVisible()
    await page.getByRole('button', { name: `Resend invitation to ${relative}` }).click()
    await expect(page.getByText(`Invitation sent to ${relative} again.`)).toBeVisible()
    await expectAccessible(page)
  })

  await test.step("finds the relative's account and turns their sign-in off and on", async () => {
    await page.goto('/admin/users')
    await expect(heading(page, 'Users')).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search users by email' }).fill(`fern-${suffix}`)
    await page.getByRole('link', { name: relative }).click()
    await expect(heading(page, relative)).toBeVisible()
    await expect(page.getByText('Status: Invited')).toBeVisible()
    await expectAccessible(page)

    await page.getByRole('button', { name: 'Turn sign-in off' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Turn sign-in off' }).click()
    await expect(page.getByText(`Sign-in is off for ${relative}.`)).toBeVisible()
    await expect(page.getByText('Status: Sign-in off')).toBeVisible()
    await page.getByRole('button', { name: 'Turn sign-in on' }).click()
    await expect(page.getByText(`Sign-in is on again for ${relative}.`)).toBeVisible()
  })

  await test.step('deletes the relative once their email is typed', async () => {
    await page.getByRole('button', { name: 'Delete user' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectAccessible(page)
    await confirmInDialog(
      page,
      `Type their email, ${relative}, to confirm`,
      relative,
      'Delete user',
    )
    await expect(heading(page, 'Users')).toBeVisible()
    await expect(page.getByText(`${relative} has been deleted.`)).toBeVisible()
  })

  await test.step('finds the tree and deletes it once its name is typed', async () => {
    await page.goto('/admin/trees')
    await expect(heading(page, 'Trees')).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search trees by name' }).fill(suffix)
    await expectAccessible(page)
    await page.getByRole('link', { name: treeName }).click()
    await expect(heading(page, treeName)).toBeVisible()
    await page.getByLabel(`Type the tree's name, ${treeName}, to confirm`).fill(treeName)
    await page.getByRole('button', { name: 'Delete the tree' }).click()
    await expect(heading(page, 'Trees')).toBeVisible()
    await expect(page.getByText(`${treeName} has been deleted.`)).toBeVisible()
    await expect(page.getByRole('link', { name: treeName })).toHaveCount(0)
  })
})

test('an owner has no Admin menu, and finds nothing at the admin pages', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/')
  await expect(heading(page, 'Family tree')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0)
  await openMenu(page, 'Your account')
  await expect(page.getByRole('list', { name: 'Admin', exact: true })).toHaveCount(0)
  for (const path of ['/admin', '/admin/users', `/admin/trees/${TREE.treeId}`]) {
    await page.goto(path)
    await expect(heading(page, 'Page not found')).toBeVisible()
  }
})
