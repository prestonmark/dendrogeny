import { expect, test } from '@playwright/test'
import {
  deleteCreatedTrees,
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  signInAs,
  TREE,
} from './fixtures.ts'

// Cloning a tree (#219), from the Tree menu to the copy. The local server copies within the
// request, so the wait between is covered by the component tests.

test.beforeEach(async ({ request }) => {
  await deleteCreatedTrees(request)
  await emptyTree(request)
  await importSample(request)
})

test.afterEach(async ({ request }) => {
  await deleteCreatedTrees(request)
})

test('an owner clones the tree, and lands on a copy that is separate from it', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}`)
  const copyName = `Copy of ${TREE.name}`

  await test.step('the Tree menu opens the page, with a name filled in', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Clone this tree' }).click()
    await expect(heading(page, 'Clone this tree')).toBeVisible()
    await expect(page.getByRole('textbox', { name: "New tree's name" })).toHaveValue(copyName)
    await expectAccessible(page)
  })

  await test.step('cloning opens the copy, with everyone in it', async () => {
    await page.getByRole('button', { name: 'Clone tree' }).click()
    await expect(
      page.getByText(/^This is your new copy, with 40 people, 15 families and 3 sources\./),
    ).toBeVisible()
    await expect(heading(page, 'Family tree')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('link', { name: copyName })).toBeVisible()
    expect(new URL(page.url()).pathname).not.toBe(`/trees/${TREE.treeId}`)
    await expectAccessible(page)
  })

  await test.step('someone in the copy has their own page there', async () => {
    await page.getByRole('combobox', { name: 'Search people' }).fill('Silas')
    await page.getByRole('option', { name: /^Silas Quillfeather/ }).click()
    await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('link', { name: copyName })).toBeVisible()
  })

  await test.step("the copy's history starts with being copied, without the other tree's name", async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
    await expect(heading(page, 'Recent changes')).toBeVisible()
    await expect(page.getByText('Copied from another tree')).toBeVisible()
  })

  await test.step('both are in the list of trees', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Your trees' }).click()
    const list = page.getByRole('list', { name: 'Your family trees' })
    await expect(list.getByRole('link', { name: TREE.name, exact: true })).toBeVisible()
    await expect(list.getByRole('link', { name: copyName, exact: true })).toBeVisible()
  })
})

test('a viewer who owns no tree is not offered a clone', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const menu = await openMenu(page, 'Tree')
  await expect(menu.getByRole('link', { name: 'Download as GEDCOM' })).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Clone this tree' })).toHaveCount(0)
})
