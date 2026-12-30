import { expect, test } from '@playwright/test'
import { expectAccessible, heading, openMenu, signInAs, SITE_NAME } from './fixtures.ts'

// The getting-started help page (#126): public, like the privacy policy, and in the menu.

const HELP = `Getting started with ${SITE_NAME}`

test('someone signed out opens the help page from the welcome page', async ({ page }) => {
  await signInAs(page, 'viewer', { signedIn: false })
  await page.goto('/')
  await page.getByRole('link', { name: 'Help' }).click()
  await expect(heading(page, HELP)).toBeVisible()
  await expect(page).toHaveURL(/\/help$/)
  await expect(page.getByRole('list', { name: 'Kinds of line' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('link', { name: `Back to ${SITE_NAME}` }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('a member opens the help page from the menu', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto('/')
  // / sends someone with one tree to it once /api/me loads; a menu opened before then closes.
  await expect(heading(page, 'Family tree')).toBeVisible()
  // The footer has a Help link too.
  await (await openMenu(page, 'Your account')).getByRole('link', { name: 'Help' }).click()
  await expect(heading(page, HELP)).toBeVisible()
  await expectAccessible(page)
})
