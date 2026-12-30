import { expect, test } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  signInAs,
  TREE,
} from './fixtures.ts'

// The tree's history (#197): an edit shows on Recent changes, and its page says what changed.
// The local server saves copies of records as the history function does, every second.

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

test('an edit shows on Recent changes, and its page says what changed', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/people/${ids.get('Silas Quillfeather') ?? ''}`)

  await test.step('the editor changes a birth date', async () => {
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await expect(heading(page, 'Edit Silas Quillfeather')).toBeVisible()
    const birth = page.getByRole('group', { name: 'Birth' })
    await birth.getByRole('textbox', { name: 'Date' }).fill('12 March 1752')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Your changes are saved.')).toBeVisible()
  })

  await test.step('Recent changes lists it first, above the import and the clear before it', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
    await expect(heading(page, 'Recent changes')).toBeVisible()
    // History outlives a clear, so earlier tests' changes follow these.
    const items = page.getByRole('list', { name: 'Recent changes' }).getByRole('listitem')
    await expect(items.nth(0)).toContainText('YouEdited Silas Quillfeather')
    await expect(items.nth(1)).toContainText('Imported 40 people, 15 families and 3 sources')
    await expect(items.nth(2)).toContainText('Cleared the tree of')
    await expectAccessible(page)
  })

  await test.step("the change's page gives the old and new date", async () => {
    await page
      .getByRole('list', { name: 'Recent changes' })
      .getByRole('listitem')
      .first()
      .getByRole('link')
      .last()
      .click()
    await expect(heading(page, 'Edited Silas Quillfeather')).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Silas Quillfeather' }).getByRole('listitem'),
    ).toHaveText(['Changed Birth: date from March 1752 to 12 March 1752'], { timeout: 10_000 })
    await expectAccessible(page)
  })

  await test.step('the person is a link back to their page', async () => {
    await page
      .getByRole('region', { name: 'Silas Quillfeather' })
      .getByRole('link', { name: 'Silas Quillfeather' })
      .click()
    await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
  })
})
