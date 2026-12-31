import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  API_URL,
  deleteCreatedTrees,
  expectAccessible,
  heading,
  openMenu,
  signInAs,
  signInAsUser,
  TREE,
  USERS,
} from './fixtures.ts'

// The account page and deleting your own account (#121). Each test has a tree of its own, and
// the people deleted are invited for the test.

const OWNER = { 'x-test-user': USERS.owner }
const TREE_NAME = 'Juniper family'
let treeId = ''

test.beforeEach(async ({ request }) => {
  await deleteCreatedTrees(request)
  const created = await request.post(`${API_URL}/api/trees`, {
    headers: OWNER,
    data: { name: TREE_NAME },
  })
  expect(created.status()).toBe(201)
  treeId = ((await created.json()) as { treeId: string }).treeId
})

test.afterEach(async ({ request }) => {
  await deleteCreatedTrees(request)
})

/** Invites someone new through the API, as the owner, with the role given; returns their ID. */
async function invite(request: APIRequestContext, role: 'viewer' | 'owner') {
  const response = await request.post(`${API_URL}/api/trees/${treeId}/invitations`, {
    headers: OWNER,
    data: { email: `relative-${crypto.randomUUID().slice(0, 8)}@example.com`, role },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { userId: string }).userId
}

test('the last owner of a tree with other members is told what to do first', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/')
  // With two trees, the sample tree and the one made above, / stays on the list of them.
  await expect(heading(page, 'Your family trees')).toBeVisible()
  await (await openMenu(page, 'Your account')).getByRole('link', { name: 'Your account' }).click()
  await expect(heading(page, 'Your account')).toBeVisible()
  await expect(
    page.getByText("You're the only owner of a tree that has other members."),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete my account' })).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('link', { name: `Members of ${TREE.name}` }).click()
  await expect(heading(page, 'Members')).toBeVisible()
})

test('a member sets their name, which stays after a reload, then clears it (#171)', async ({
  page,
  request,
}) => {
  const userId = await invite(request, 'viewer')
  await signInAsUser(page, userId)
  await page.goto('/account')
  const field = page.getByRole('textbox', { name: 'Your name' })

  await test.step('saving the name says so and passes axe', async () => {
    await expect(field).toHaveValue('')
    await field.fill('  Wren Juniper ')
    await page.getByRole('button', { name: 'Save your name' }).click()
    await expect(page.getByText('Your name is saved.')).toBeVisible()
    await expect(field).toHaveValue('Wren Juniper')
    await expectAccessible(page)
  })

  await test.step('it comes back after a reload, from the API', async () => {
    await page.reload()
    await expect(field).toHaveValue('Wren Juniper')
    const me = await request.get(`${API_URL}/api/me`, { headers: { 'x-test-user': userId } })
    expect(((await me.json()) as { name?: string }).name).toBe('Wren Juniper')
  })

  await test.step('a name too long is explained, and emptying the field clears it', async () => {
    await field.fill('a'.repeat(81))
    await page.getByRole('button', { name: 'Save your name' }).click()
    await expect(page.getByText('Use 80 characters or fewer.')).toBeVisible()
    await expect(field).toBeFocused()
    await expectAccessible(page)
    await field.fill('')
    await page.getByRole('button', { name: 'Save your name' }).click()
    await expect(page.getByText('Your name is cleared.')).toBeVisible()
    await page.reload()
    await expect(field).toHaveValue('')
  })
})

test('an invited member deletes their account, leaving the tree', async ({ page, request }) => {
  const userId = await invite(request, 'viewer')
  await signInAsUser(page, userId)
  await page.goto('/account')

  await test.step('the dialog says which tree they leave', async () => {
    await page.getByRole('button', { name: 'Delete my account' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
    await expect(dialog.getByRole('list', { name: "Trees you'll leave" })).toContainText(TREE_NAME)
    await expectAccessible(page)
    await dialog.getByRole('button', { name: 'Delete my account' }).click()
  })

  await test.step('they reach the goodbye page, and are no longer a member', async () => {
    await expect(heading(page, 'Your account has been deleted')).toBeVisible()
    await expectAccessible(page)
    const members = await request.get(`${API_URL}/api/trees/${treeId}/members`, { headers: OWNER })
    const { members: listed } = (await members.json()) as { members: { userId: string }[] }
    expect(listed.map((member) => member.userId)).not.toContain(userId)
  })
})

test('the only member of a tree types its name to delete it with their account', async ({
  page,
  request,
}) => {
  // The invited owner is left alone in the tree once the local owner leaves.
  const userId = await invite(request, 'owner')
  const left = await request.delete(`${API_URL}/api/trees/${treeId}/membership`, {
    headers: OWNER,
  })
  expect(left.status()).toBe(204)

  await signInAsUser(page, userId)
  await page.goto('/account')
  await page.getByRole('button', { name: 'Delete my account' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
  const confirm = dialog.getByRole('button', { name: 'Delete my account' })

  await test.step('the button waits for the exact name', async () => {
    const field = dialog.getByLabel(`Type ${TREE_NAME} to delete it`)
    await field.fill(TREE_NAME.toLowerCase())
    await expect(confirm).toBeDisabled()
    await field.fill(TREE_NAME)
    await expect(confirm).toBeEnabled()
    await expectAccessible(page)
    await confirm.click()
  })

  await test.step('the tree goes with the account', async () => {
    await expect(heading(page, 'Your account has been deleted')).toBeVisible()
    const graph = await request.get(`${API_URL}/api/trees/${treeId}/graph`, {
      headers: { 'x-test-user': userId },
    })
    expect(graph.status()).toBe(403)
  })
})
