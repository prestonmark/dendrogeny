import { expect, test } from '@playwright/test'
import { expectAccessible, heading, signInAs, signInAsUser, TREE } from './fixtures.ts'

// The system admin (ADR 0012, #122). The local server's admin, local-admin, is in the admins
// group and in no tree.

test('the admin reaches the Admin page, but not a tree they are not a member of', async ({
  page,
}) => {
  await signInAsUser(page, 'local-admin')
  await page.goto('/')

  await test.step('the menu leads to the Admin page', async () => {
    await expect(
      page.getByText("You're the site's admin, and not a member of any tree."),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Admin', exact: true }).click()
    await expect(heading(page, 'Admin')).toBeVisible()
    await expectAccessible(page)
  })

  await test.step("the sample tree's page stays closed", async () => {
    await page.goto(`/trees/${TREE.treeId}`)
    await expect(heading(page, 'Tree not found')).toBeVisible()
  })
})

test('an owner has no Admin link, and the Admin page turns them away', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  await page.goto('/admin')
  await expect(page.getByText("Only the site's admin can see this page.")).toBeVisible()
})
