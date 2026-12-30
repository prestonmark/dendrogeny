import { expect, test } from '@playwright/test'
import { expectAccessible, heading, signInAs, SITE_NAME, TREE } from './fixtures.ts'

test('a visitor signs in from the welcome page and lands on their tree', async ({ page }) => {
  await signInAs(page, 'owner', { signedIn: false })
  await page.goto('/')
  await expect(heading(page, SITE_NAME)).toBeVisible()
  await expectAccessible(page)

  await page.getByRole('button', { name: 'Sign in' }).click()
  // Their only tree opens straight away.
  await expect(heading(page, 'Family tree')).toBeVisible()
  await expect(page).toHaveURL(`/trees/${TREE.treeId}`)
  await expect(page.getByRole('link', { name: TREE.name, exact: true })).toBeVisible()
  await expectAccessible(page)
})

test('signing in returns to the page opened before', async ({ page }) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto(`/trees/${TREE.treeId}/relationship`)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(heading(page, 'How are we related?')).toBeVisible()
  await expect(page).toHaveURL(`/trees/${TREE.treeId}/relationship`)
})

test("the owner's menu leads to managing the tree, and to signing out", async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(heading(page, 'Family tree')).toBeVisible()

  await page.getByRole('button', { name: 'Menu' }).click()
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Manage this tree' }).click()
  await expect(heading(page, 'Manage this tree')).toBeVisible()
  await expect(page).toHaveURL(`/trees/${TREE.treeId}/manage`)
  // Focus moves to the new page's heading, for screen readers and keyboards.
  await expect(heading(page, 'Manage this tree')).toBeFocused()

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test("a viewer can't manage the tree", async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(heading(page, 'Family tree')).toBeVisible()

  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Manage this tree' })).toHaveCount(0)

  // Opening its address directly says why, and offers the way back.
  await page.goto(`/trees/${TREE.treeId}/manage`)
  await expect(
    page.getByText("Only the tree's owner can import, export or clear it."),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Import' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Back to the tree' }).click()
  await expect(heading(page, 'Family tree')).toBeVisible()
})

test('an address that leads nowhere says so', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}/nowhere`)
  await expect(heading(page, 'Page not found')).toBeVisible()
  await expectAccessible(page)
})

test('the site serves its icons, linked from every page (#178)', async ({ page, request }) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto('/')
  await expect(heading(page, SITE_NAME)).toBeVisible()
  const icons = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
  expect(icons).toEqual(['/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png'])
  for (const [href, type] of [
    ['/favicon.svg', 'image/svg+xml'],
    ['/favicon-32.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
  ] as const) {
    const response = await request.get(href)
    expect(response.status(), href).toBe(200)
    expect(response.headers()['content-type'], href).toContain(type)
  }
})
