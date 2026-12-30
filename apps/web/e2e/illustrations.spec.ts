import { expect, test, type Page } from '@playwright/test'
import { emptyTree, expectAccessible, heading, signInAs, signInAsUser, TREE } from './fixtures.ts'

// The illustrations (#181): decoration on the sign-in page, the empty pages and Page not
// found, and described pictures on the help page. Each page still passes axe with them, in
// light mode on a desktop and dark mode on a phone.

const picture = (page: Page, name: string) => page.locator(`svg[data-picture="${name}"]`)

/** Nothing on the page is wider than the window. */
async function fits(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
}

test('the sign-in page shows the welcome picture and keeps Sign in above the fold', async ({
  page,
}) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto('/')
  await expect(picture(page, 'welcome')).toBeVisible()
  const button = await page.getByRole('button', { name: 'Sign in' }).boundingBox()
  expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(
    page.viewportSize()?.height ?? 0,
  )
  await fits(page)
  await expectAccessible(page)
})

test('someone in no tree sees the acorn and sprout', async ({ page }) => {
  // The local admin is in no tree.
  await signInAsUser(page, 'local-admin')
  await page.goto('/')
  await expect(heading(page, 'Your family trees')).toBeVisible()
  await expect(picture(page, 'no-trees')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})

test('an empty tree shows the sprout above Add the first person, and to a viewer', async ({
  page,
  request,
}) => {
  await emptyTree(request)
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}`)
  const add = await page.getByRole('link', { name: 'Add the first person' }).boundingBox()
  const art = await picture(page, 'empty-tree').boundingBox()
  expect((art?.y ?? 0) + (art?.height ?? 0)).toBeLessThanOrEqual(add?.y ?? 0)
  await fits(page)
  await expectAccessible(page)
})

test('a viewer of an empty tree sees the same picture', async ({ page, request }) => {
  await emptyTree(request)
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(page.getByText('This tree is empty.')).toBeVisible()
  await expect(picture(page, 'empty-tree')).toBeVisible()
  await expectAccessible(page)
})

test('Page not found shows the signpost', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto('/nowhere')
  await expect(heading(page, 'Page not found')).toBeVisible()
  await expect(picture(page, 'not-found')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})

test('the help page has three described pictures', async ({ page }) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto('/help')
  for (const name of [
    /^Tapping a box centers the tree on that person/,
    /^The Options panel/,
    /^A person's Family section/,
  ]) {
    await expect(page.getByRole('img', { name })).toBeVisible()
  }
  await fits(page)
  await expectAccessible(page)
})
