import { expect, test, type Page } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  openMore,
  signInAs,
  TREE,
} from './fixtures.ts'

// The tree's history (#197, #214): an edit shows on Recent changes and on the person's History,
// and its page says what changed. The local server saves copies of records as the history
// function does, every second.

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

const BIRTH_LINE = 'Changed Birth: date from March 1752 to 12 March 1752'

/** Signs in as an editor and changes Silas Quillfeather's birth date, ending on his page. */
async function changeBirthDate(page: Page) {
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
}

/** The changes a person's History lists, outermost items only. */
const historyItems = (page: Page) =>
  page.getByRole('list', { name: 'Changes' }).locator(':scope > li')

test('an edit shows on Recent changes, and its page says what changed', async ({ page }) => {
  await changeBirthDate(page)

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
    ).toHaveText([BIRTH_LINE], { timeout: 10_000 })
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

test("a person's History lists their changes, and stays after they are deleted", async ({
  page,
}) => {
  await changeBirthDate(page)

  await test.step('History, in More, lists the change with what it changed', async () => {
    await (await openMore(page)).getByRole('link', { name: 'History' }).click()
    await expect(heading(page, 'History of Silas Quillfeather')).toBeVisible()
    await expect(page.getByText(/^Last changed by you on /)).toBeVisible()
    await expect(historyItems(page).first()).toContainText(BIRTH_LINE, { timeout: 10_000 })
    await expectAccessible(page)
  })

  await test.step('the editor deletes him', async () => {
    await page.getByRole('link', { name: 'Back to Silas Quillfeather' }).click()
    await (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Delete Silas Quillfeather?' })
      .getByRole('button', { name: 'Delete Silas Quillfeather' })
      .click()
    await expect(page.getByText('Silas Quillfeather has been deleted.')).toBeVisible()
  })

  await test.step('the deletion links to his history, which keeps the earlier change', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
    await page
      .getByRole('list', { name: 'Recent changes' })
      .getByRole('listitem')
      .first()
      .getByRole('link')
      .last()
      .click()
    await expect(heading(page, 'Deleted a person')).toBeVisible()
    await page.getByRole('link', { name: 'Silas Quillfeather (deleted)' }).click()
    await expect(heading(page, 'History of Silas Quillfeather (deleted)')).toBeVisible()
    await expect(historyItems(page).first()).toContainText('Deleted a person', { timeout: 10_000 })
    await expect(historyItems(page).nth(1)).toContainText(BIRTH_LINE)
    await expectAccessible(page)
  })
})
