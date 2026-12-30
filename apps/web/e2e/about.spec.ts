import { expect, test } from '@playwright/test'
import {
  CREATOR_NAME,
  expectAccessible,
  heading,
  openMenu,
  signInAs,
  SITE_NAME,
} from './fixtures.ts'

// The About page (#179): public, like Help and Privacy, linked from the footer and the
// profile menu. The e2e build uses a made-up creator name.

const ABOUT = `About ${SITE_NAME}`

test('someone signed out opens About from the footer', async ({ page }) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto('/')
  await page.locator('footer').getByRole('link', { name: 'About' }).click()
  await expect(heading(page, ABOUT)).toBeVisible()
  await expect(page).toHaveURL(/\/about$/)
  await expect(page.getByText(`was built by ${CREATOR_NAME}`, { exact: false })).toBeVisible()
  await expect(page.getByRole('link', { name: 'source code on GitHub' })).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\//,
  )
  await expectAccessible(page)
  await page.getByRole('link', { name: `Back to ${SITE_NAME}` }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('a member opens About from the profile menu', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto('/')
  // / sends someone with one tree to it once /api/me loads; a menu opened before then closes.
  await expect(heading(page, 'Family tree')).toBeVisible()
  await (await openMenu(page, 'Your account')).getByRole('link', { name: 'About' }).click()
  await expect(heading(page, ABOUT)).toBeVisible()
  await expectAccessible(page)
})
