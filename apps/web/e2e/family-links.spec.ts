import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  API_URL,
  emptyTree,
  expectAccessible,
  heading,
  openMore,
  signInAs,
  TREE,
  USERS,
} from './fixtures.ts'

const MOTHER = '92000000-0000-4000-8000-000000000001'
const CHILD = '92000000-0000-4000-8000-000000000002'

/** Adds two people who aren't linked to anyone, through the API, as an editor. */
async function addTwoPeople(request: APIRequestContext) {
  const person = (id: string, given: string) => ({
    action: 'create',
    type: 'person',
    record: { id, sex: 'female', names: [{ given, surname: 'Brightwater' }] },
  })
  const response = await request.post(`${API_URL}/api/trees/${TREE.treeId}/changes`, {
    headers: { 'x-test-user': USERS.editor },
    data: { changes: [person(MOTHER, 'Hazel'), person(CHILD, 'Wren')] },
  })
  expect(response.status()).toBe(200)
}

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  await addTwoPeople(request)
})

test('an editor links two people as parent and child, marks the child adopted, then unlinks them', async ({
  page,
}) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/people/${MOTHER}`)
  await expect(heading(page, 'Hazel Brightwater')).toBeVisible()

  await test.step('Family links links an existing person as a child', async () => {
    await (await openMore(page)).getByRole('link', { name: 'Family links' }).click()
    await expect(heading(page, 'Family links for Hazel Brightwater')).toBeVisible()
    await page
      .getByRole('group', { name: "How they're related" })
      .getByRole('radio', { name: 'Child' })
      .check()
    const box = page.getByRole('combobox', { name: 'Person' })
    await box.fill('wren')
    await box.press('Enter')
    await page.getByRole('button', { name: 'Link', exact: true }).click()
    await expect(
      page.getByText("Wren Brightwater is now linked as Hazel Brightwater's child."),
    ).toBeVisible()
    await expectAccessible(page)
  })

  const family = page.getByRole('region', { name: 'Parent, with no partner recorded' })
  await test.step('the child is marked as adopted', async () => {
    await family
      .getByRole('combobox', { name: "Wren Brightwater is Hazel Brightwater's" })
      .selectOption('adopted')
    await family.getByRole('button', { name: 'Save relationships' }).click()
    await expect(page.getByText('The relationships are saved.')).toBeVisible()
    await page.goto(`/trees/${TREE.treeId}/people/${CHILD}`)
    await expect(page.getByRole('region', { name: 'Family' })).toContainText('Adoptive mother')
  })

  await test.step('then unlinked, after a confirmation, which removes the family', async () => {
    await page.goto(`/trees/${TREE.treeId}/people/${MOTHER}/family`)
    await family.getByRole('button', { name: 'Remove Wren Brightwater from this family' }).click()
    const dialog = page.getByRole('dialog', { name: 'Remove Wren Brightwater from this family?' })
    await expect(dialog).toContainText('the family is removed')
    await expectAccessible(page)
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByText('Wren Brightwater is no longer in that family.')).toBeVisible()
    await expect(family).toHaveCount(0)
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
  })
})

test('a viewer has no family links', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}/people/${MOTHER}`)
  await expect(heading(page, 'Hazel Brightwater')).toBeVisible()
  await expect((await openMore(page)).getByRole('link', { name: 'Family links' })).toHaveCount(0)
})
