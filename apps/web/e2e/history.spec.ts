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

test('an editor undoes a deletion from Recent changes, and the person is back in the tree', async ({
  page,
}) => {
  await signInAs(page, 'editor')
  const personPage = `/trees/${TREE.treeId}/people/${ids.get('Silas Quillfeather') ?? ''}`
  await page.goto(personPage)
  const relatives = page.getByRole('region', { name: 'Family' })
  await expect(relatives.getByRole('link').first()).toBeVisible()
  const linksBefore = await relatives.getByRole('link').allTextContents()

  await test.step('the editor deletes him, and opens the change', async () => {
    await (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Delete Silas Quillfeather?' })
      .getByRole('button', { name: 'Delete Silas Quillfeather' })
      .click()
    await expect(page.getByText('Silas Quillfeather has been deleted.')).toBeVisible()
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
    await page
      .getByRole('list', { name: 'Recent changes' })
      .getByRole('listitem')
      .first()
      .getByRole('link')
      .last()
      .click()
    await expect(heading(page, 'Deleted a person')).toBeVisible()
  })

  await test.step('undoing it opens the new change, linked to the one undone', async () => {
    await page.getByRole('button', { name: 'Undo this change' }).click({ timeout: 10_000 })
    const dialog = page.getByRole('dialog', { name: 'Undo this change?' })
    await expect(dialog).toBeVisible()
    await expectAccessible(page)
    await dialog.getByRole('button', { name: 'Undo this change' }).click()
    await expect(heading(page, 'Undid a change to Silas Quillfeather')).toBeVisible()
    await expect(page.getByRole('link', { name: 'See the change it undid' })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('he is back, with the same relatives', async () => {
    await page.goto(personPage)
    await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
    await expect(relatives.getByRole('link')).toHaveText(linksBefore)
  })
})

test("an editor restores an earlier version from a person's History", async ({ page }) => {
  await changeBirthDate(page)
  await (await openMore(page)).getByRole('link', { name: 'History' }).click()
  // He was imported, so how he came is only before his first change.
  const before = page.getByRole('region', { name: 'Before these changes' })
  await before.getByRole('button', { name: /^Restore this version/ }).click({ timeout: 10_000 })
  const dialog = page.getByRole('dialog', { name: 'Restore this version?' })
  await expect(dialog).toBeVisible()
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Restore this version' }).click()
  await expect(page.getByText('The earlier version is now the current one.')).toBeVisible()
  await expect(historyItems(page).first()).toContainText(
    'Changed Birth: date from 12 March 1752 to March 1752',
    { timeout: 10_000 },
  )
  await expect(historyItems(page).first()).toContainText(
    'Restored an earlier version of Silas Quillfeather',
  )
})

test('a viewer is not offered undo or restore', async ({ page, browser }) => {
  await changeBirthDate(page)
  await (await openMore(page)).getByRole('link', { name: 'History' }).click()
  await expect(historyItems(page).first()).toContainText(BIRTH_LINE, { timeout: 10_000 })
  await historyItems(page).first().getByRole('link').last().click()
  await expect(page.getByRole('button', { name: 'Undo this change' })).toBeVisible()
  const address = page.url()

  const viewer = await (await browser.newContext()).newPage()
  await signInAs(viewer, 'viewer')
  await viewer.goto(address)
  await expect(viewer.getByText(BIRTH_LINE)).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Undo this change' })).toHaveCount(0)
  await viewer.context().close()
})

test("an owner removes a person's history, and its details are gone for everyone", async ({
  page,
  browser,
}) => {
  await changeBirthDate(page)
  await (await openMore(page)).getByRole('link', { name: 'History' }).click()
  await expect(historyItems(page).first()).toContainText(BIRTH_LINE, { timeout: 10_000 })
  await expect(page.getByRole('button', { name: 'Remove this history' })).toHaveCount(0)

  const owner = await (await browser.newContext()).newPage()
  await signInAs(owner, 'owner')
  await owner.goto(page.url())
  await owner.getByRole('button', { name: 'Remove this history' }).click()
  const dialog = owner.getByRole('dialog', { name: 'Remove this history?' })
  await expect(dialog).toBeVisible()
  await expectAccessible(owner)
  await dialog.getByRole('button', { name: 'Remove this history' }).click()
  await expect(owner.getByText('The history has been removed.')).toBeVisible()
  await expect(historyItems(owner)).toHaveCount(1)
  await expect(historyItems(owner)).toContainText('These details were removed from the history.')
  await expectAccessible(owner)
  await owner.context().close()

  await test.step('the editor sees the change without its details, and who removed them', async () => {
    await page.reload()
    await expect(historyItems(page).first()).toContainText('These details were removed')
    await expect(page.getByText(BIRTH_LINE)).toHaveCount(0)
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Recent changes' }).click()
    await expect(
      page.getByRole('list', { name: 'Recent changes' }).getByRole('listitem').first(),
    ).toContainText('Removed the history of Silas Quillfeather')
  })
})
