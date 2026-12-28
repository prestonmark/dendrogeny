import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  API_URL,
  deleteCreatedTrees,
  EMAILS,
  expectAccessible,
  heading,
  signInAs,
  signInAsUser,
  USERS,
} from './fixtures.ts'

// The Members page and leaving a tree (#119). Each test has a tree of its own, so its
// invitations count against that tree's daily limit, not the sample tree's.

const OWNER = { 'x-test-user': USERS.owner }
const TREE_NAME = 'Quince family'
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

/** A made-up address no test has used. */
const newAddress = () => `relative-${crypto.randomUUID().slice(0, 8)}@example.com`

/** Invites someone through the API, as the owner, and returns their user ID. */
async function inviteThroughApi(request: APIRequestContext, email: string) {
  const response = await request.post(`${API_URL}/api/trees/${treeId}/invitations`, {
    headers: OWNER,
    data: { email, role: 'viewer' },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { userId: string }).userId
}

test('the owner invites someone, sends it again, changes their role and removes them', async ({
  page,
}) => {
  const email = newAddress()
  await signInAs(page, 'owner')
  await page.goto(`/trees/${treeId}`)

  await test.step('the menu leads to the Members page', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('link', { name: 'Members', exact: true }).click()
    await expect(heading(page, 'Members')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: EMAILS.owner })).toContainText(
      '(you)',
    )
    await expectAccessible(page)
  })

  const form = page.getByRole('form', { name: 'Invite someone' })
  const row = page.getByRole('listitem').filter({ hasText: email })

  await test.step('a mistyped address is shown next to the field', async () => {
    await form.getByLabel('Email address').fill('not-an-address')
    await form.getByRole('button', { name: 'Send invitation' }).click()
    await expect(page.getByText('Enter an email address, such as name@example.com.')).toBeVisible()
    await expect(form.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true')
    await expectAccessible(page)
  })

  await test.step('invite them as an editor', async () => {
    await form.getByLabel('Email address').fill(email)
    await form.getByLabel('Role').selectOption('editor')
    await form.getByRole('button', { name: 'Send invitation' }).click()
    await expect(page.getByText(`Invitation sent to ${email}.`)).toBeVisible()
    await expect(row).toContainText('Invited')
    await expect(row.getByRole('combobox', { name: /^Role/ })).toHaveValue('editor')
  })

  await test.step('send the invitation again', async () => {
    await row.getByRole('button', { name: /^Resend invitation/ }).click()
    await expect(page.getByText(`Invitation sent to ${email} again.`)).toBeVisible()
  })

  await test.step('make them a viewer, which lasts', async () => {
    await row.getByRole('combobox', { name: /^Role/ }).selectOption('viewer')
    await expect(page.getByText(`${email} is now a viewer.`)).toBeVisible()
    await page.reload()
    await expect(row.getByRole('combobox', { name: /^Role/ })).toHaveValue('viewer')
  })

  await test.step('remove them, once the dialog says what happens', async () => {
    await row.getByRole('button', { name: /^Remove/ }).click()
    const dialog = page.getByRole('dialog', { name: `Remove ${email} from ${TREE_NAME}?` })
    await expect(dialog).toContainText('their account is deleted too')
    await expectAccessible(page)
    await dialog.getByRole('button', { name: `Remove ${email}` }).click()
    await expect(page.getByText(`${email} has been removed.`)).toBeVisible()
    await expect(row).toHaveCount(0)
  })

  await test.step('the only member is told how to leave instead', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('button', { name: 'Leave this tree' }).click()
    const dialog = page.getByRole('dialog', { name: `Leave ${TREE_NAME}?` })
    await expect(dialog).toContainText(`You're the only member of ${TREE_NAME}.`)
    await expect(dialog.getByRole('button', { name: `Leave ${TREE_NAME}` })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  })
})

test('an invited member leaves the tree, which was their only one', async ({ page, request }) => {
  const userId = await inviteThroughApi(request, newAddress())
  await signInAsUser(page, userId)
  await page.goto(`/trees/${treeId}`)

  await test.step('the menu offers no Members page, only leaving', async () => {
    await expect(page.getByRole('link', { name: TREE_NAME, exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Menu' }).click()
    await expect(page.getByRole('link', { name: 'Members', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Leave this tree' }).click()
  })

  await test.step('the dialog says their account goes with it', async () => {
    const dialog = page.getByRole('dialog', { name: `Leave ${TREE_NAME}?` })
    await expect(dialog).toContainText(
      "It's the only tree you're in, so your account will be deleted and you'll be signed out.",
    )
    await expectAccessible(page)
    await dialog.getByRole('button', { name: `Leave ${TREE_NAME}` }).click()
  })

  await test.step('they are signed out to the goodbye page, and no longer a member', async () => {
    await expect(heading(page, 'Your account has been deleted')).toBeVisible()
    const members = await request.get(`${API_URL}/api/trees/${treeId}/members`, { headers: OWNER })
    const { members: listed } = (await members.json()) as { members: { userId: string }[] }
    expect(listed.map((member) => member.userId)).not.toContain(userId)
  })
})
