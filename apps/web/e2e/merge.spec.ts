import { randomUUID } from 'node:crypto'
import { parseDate } from '@dendrogeny/domain'
import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  API_URL,
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  openMore,
  signInAs,
  TREE,
  USERS,
} from './fixtures.ts'

// Merging someone entered twice (#201): from Possible duplicates to one person, and back again
// with undo. Made-up people.

const NAME = 'Silas Quillfeather'
let ids: Map<string, string>
let again: string

/** Enters Silas a second time through the API: married to the same person, with one of the same children. */
async function enterAgain(request: APIRequestContext): Promise<string> {
  // The first of a pair is the one kept unless you choose, and pairs are in order of ID.
  const id = `ffffffff${randomUUID().slice(8)}`
  const person = {
    id,
    sex: 'male',
    names: [{ given: 'Silas', surname: 'Quillfeather' }],
    events: [
      { type: 'birth', date: parseDate('1752').date },
      { type: 'death', date: parseDate('1821').date },
    ],
    attributes: [{ type: 'occupation', value: 'Clockmaker' }],
  }
  const family = {
    id: randomUUID(),
    partners: [id, ids.get('Temperance Marrowdale')],
    children: [{ personId: ids.get('Abel Quillfeather') }],
  }
  const response = await request.post(`${API_URL}/api/trees/${TREE.treeId}/changes`, {
    headers: { 'x-test-user': USERS.editor },
    data: {
      changes: [
        { action: 'create', type: 'person', record: person },
        { action: 'create', type: 'family', record: family },
      ],
    },
  })
  expect(response.status()).toBe(200)
  return id
}

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
  again = await enterAgain(request)
})

test('an editor merges someone entered twice, and can undo it', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}`)
  const pair = page.locator(`[data-pair~="${again}"]`).first()

  await test.step('the Tree menu opens Possible duplicates, which lists the two', async () => {
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Possible duplicates' }).click()
    await expect(heading(page, 'Possible duplicates')).toBeVisible()
    await expect(pair).toContainText('the same person')
    await expect(pair).toContainText('Alike: same name')
    await expectAccessible(page)
  })

  await test.step('the merge page compares them, and asks which death is right', async () => {
    await pair.getByRole('link', { name: `Merge ${NAME} and ${NAME}` }).click()
    await expect(heading(page, 'Merge two people')).toBeVisible()
    await expect(page.getByRole('row', { name: /^Facts/ })).toContainText('Clockmaker')
    await expect(page.getByRole('group', { name: 'Birth' })).toHaveCount(0)
    const death = page.getByRole('group', { name: 'Death' })
    await expect(death.getByRole('radio', { name: '1820' })).toBeChecked()
    await death.getByRole('radio', { name: '1821' }).check()
    await expectAccessible(page)
  })

  await test.step('merging opens the one person left, with the facts of both', async () => {
    await page.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(page.getByText('The two are now one person.')).toBeVisible()
    await expect(heading(page, NAME)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/people/${ids.get(NAME) ?? ''}$`))
    const main = page.getByRole('main')
    await expect(main).toContainText('Clergyman')
    await expect(main).toContainText('Clockmaker')
    await expect(main).toContainText('1821')
    // One marriage, not two.
    await expect(
      page.getByRole('region', { name: 'Family' }).getByRole('link', { name: /^Temperance/ }),
    ).toHaveCount(1)
    await expectAccessible(page)
  })

  await test.step('undoing it brings the other back', async () => {
    await page.getByRole('link', { name: 'See what changed, or undo it' }).click()
    await expect(heading(page, `Merged two records of ${NAME}`)).toBeVisible()
    // The copies the undo needs are saved a moment after the change.
    await page.getByRole('button', { name: 'Undo this change' }).click({ timeout: 10_000 })
    const dialog = page.getByRole('dialog', { name: 'Undo this change?' })
    await dialog.getByRole('button', { name: 'Undo this change' }).click()
    await expect(dialog).toHaveCount(0)
    await page.goto(`/trees/${TREE.treeId}/people/${again}`)
    await expect(heading(page, NAME)).toBeVisible()
  })
})

test('a pair marked as not the same person stays off the list', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/duplicates`)
  const pairs = page.locator(`[data-pair~="${again}"]`)
  await expect(pairs).toHaveCount(1)

  await pairs.getByRole('button', { name: /^Not the same person/ }).click()
  await expect(page.getByText(`${NAME} and ${NAME} won't be suggested again.`)).toBeVisible()
  await expect(pairs).toHaveCount(0)
  await expectAccessible(page)

  await page.reload()
  await expect(heading(page, 'Possible duplicates')).toBeVisible()
  await expect(page.getByText(/^No one in this tree looks like/)).toBeVisible()
})

test("someone's page offers a merge with anyone, found by name", async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/people/${again}`)
  await (await openMore(page)).getByRole('link', { name: 'Merge with…' }).click()
  await expect(heading(page, 'Merge two people')).toBeVisible()
  await expectAccessible(page)

  await page.getByRole('combobox', { name: `The other record of ${NAME}` }).fill('Agnes')
  await page.getByRole('option', { name: /^Agnes Quillfeather/ }).click()
  await expect(page.getByRole('table')).toContainText('Agnes Quillfeather')
  await expect(page.getByRole('button', { name: 'Merge', exact: true })).toBeVisible()
})
