import { expect, test } from '@playwright/test'
import {
  API_URL,
  deleteCreatedTrees,
  expectAccessible,
  heading,
  signInAs,
  USERS,
} from './fixtures.ts'

// Renaming a tree from the owner's page (#120), on a tree of its own so the sample tree keeps
// its name for the other specs.

const OWNER = { 'x-test-user': USERS.owner }
let treeId = ''

test.beforeEach(async ({ request }) => {
  await deleteCreatedTrees(request)
  const created = await request.post(`${API_URL}/api/trees`, {
    headers: OWNER,
    data: { name: 'Hazel family' },
  })
  expect(created.status()).toBe(201)
  treeId = ((await created.json()) as { treeId: string }).treeId
})

test.afterEach(async ({ request }) => {
  await deleteCreatedTrees(request)
})

test('the owner renames the tree, and the header and the tree list show the new name', async ({
  page,
}) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${treeId}/manage`)
  const section = page.getByRole('region', { name: 'Tree name' })

  await test.step('a blank name is shown next to the field', async () => {
    await expect(heading(page, 'Manage this tree')).toBeVisible()
    await section.getByLabel('Name').fill(' ')
    await section.getByRole('button', { name: 'Save' }).click()
    await expect(section.getByText('Give the tree a name.')).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('save the new name', async () => {
    await section.getByLabel('Name').fill('Rowan family')
    await section.getByRole('button', { name: 'Save' }).click()
    await expect(section.getByText('Renamed to Rowan family.')).toBeVisible()
    await expect(page.getByRole('banner').getByRole('link', { name: 'Rowan family' })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the tree list shows it, after a reload too', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Your trees' }).click()
    const list = page.getByRole('list', { name: 'Your family trees' })
    await expect(list.getByRole('link', { name: 'Rowan family', exact: true })).toBeVisible()
    await page.reload()
    await expect(list.getByRole('link', { name: 'Rowan family', exact: true })).toBeVisible()
    await expect(list.getByRole('link', { name: 'Hazel family', exact: true })).toHaveCount(0)
  })
})
