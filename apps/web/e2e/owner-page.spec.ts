import { expect, test } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  openMenu,
  SAMPLE_FILE,
  signInAs,
  TREE,
} from './fixtures.ts'

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
})

// One journey through the owner's page, using the real upload link: the local
// API stands in for the transfers bucket and runs the import when the file arrives.
test('the owner imports a GEDCOM file and clears the tree', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}`)

  await test.step('an empty tree offers an import', async () => {
    await expect(page.getByText('This tree is empty.')).toBeVisible()
    await page.getByRole('link', { name: 'Import a GEDCOM file' }).click()
    await expect(heading(page, 'Manage this tree')).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('import the sample family', async () => {
    await page.getByLabel('GEDCOM file', { exact: true }).setInputFiles(SAMPLE_FILE)
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Imported' })).toBeVisible()
    await expect(page.getByRole('row', { name: 'People 40' })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Families 15' })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Sources 3' })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the tree shows what was imported', async () => {
    await page.getByRole('link', { name: TREE.name, exact: true }).click()
    await expect(heading(page, 'Family tree')).toBeVisible()
    await expect(page.getByRole('group', { name: /^Family tree centered on/ })).toBeVisible()
  })

  await test.step('the Manage page no longer offers a download (#193)', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Manage this tree' }).click()
    await expect(heading(page, 'Manage this tree')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download GEDCOM' })).toHaveCount(0)
  })

  await test.step('clear the tree once its name is typed', async () => {
    const clear = page.getByRole('button', { name: 'Clear the tree' })
    await expect(clear).toBeDisabled()
    await page.getByLabel(`Type the tree's name, ${TREE.name}, to confirm`).fill(TREE.name)
    await clear.click()
    await expect(
      page.getByText('Cleared. 40 people, 15 families and 3 sources were deleted.'),
    ).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the tree is empty again', async () => {
    await page.getByRole('link', { name: TREE.name, exact: true }).click()
    await expect(page.getByText('This tree is empty.')).toBeVisible()
  })
})
