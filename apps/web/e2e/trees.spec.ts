import { expect, test } from '@playwright/test'
import { deleteCreatedTrees, expectAccessible, heading, signInAs, TREE } from './fixtures.ts'

// Creating and deleting trees (#109).

test.afterEach(async ({ request }) => {
  await deleteCreatedTrees(request)
})

test('an owner creates a tree, starts it, then deletes it', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/')
  await expect(heading(page, 'Family tree')).toBeVisible()

  await test.step('creating it from the menu', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page
      .getByRole('navigation', { name: 'Menu' })
      .getByRole('link', { name: 'Create a tree' })
      .click()
    await expect(heading(page, 'Create a tree')).toBeVisible()
    await page.getByRole('textbox', { name: 'Tree name' }).fill('Scenario tree')
    await expectAccessible(page)
    await page.getByRole('button', { name: 'Create tree' }).click()
    await expect(page.getByText('This tree is empty.')).toBeVisible()
    await expect(
      page.getByRole('banner').getByRole('link', { name: 'Scenario tree' }),
    ).toBeVisible()
  })

  await test.step('adding its first person', async () => {
    await page.getByRole('link', { name: 'Add the first person' }).click()
    await page
      .getByRole('group', { name: 'Name', exact: true })
      .getByRole('textbox', { name: 'Given names' })
      .fill('Moss')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('group', { name: 'Family tree centered on Moss' })).toBeVisible()
  })

  await test.step('deleting it from its Manage page', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Manage this tree' }).click()
    const section = page.getByRole('region', { name: 'Delete the tree' })
    await section
      .getByLabel("Type the tree's name, Scenario tree, to confirm")
      .fill('Scenario tree')
    await expectAccessible(page)
    await section.getByRole('button', { name: 'Delete the tree' }).click()

    await expect(heading(page, 'Your family trees')).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Scenario tree has been deleted.')
    const list = page.getByRole('list', { name: 'Your family trees' })
    await expect(list.getByRole('link', { name: TREE.name, exact: true })).toBeVisible()
    await expect(list.getByRole('link', { name: 'Scenario tree', exact: true })).toHaveCount(0)
    await expectAccessible(page)
  })
})

test("the sample tree can't be deleted while it is the only one its owner owns", async ({
  page,
}) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}/manage`)
  await expect(
    page.getByText(
      'This is the only tree you own. Create another tree before deleting this one, so you can still create trees.',
    ),
  ).toBeVisible()
})

test('a viewer is not offered a new tree', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByRole('navigation', { name: 'Menu' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Create a tree' })).toHaveCount(0)
})
