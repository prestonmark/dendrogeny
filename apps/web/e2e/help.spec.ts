import { expect, test } from '@playwright/test'
import { expectAccessible, heading, SITE_NAME, signInAs } from './fixtures.ts'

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
  await page.getByRole('button', { name: 'Menu' }).click()
  // The footer has a Help link too.
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Help' }).click()
  await expect(heading(page, HELP)).toBeVisible()
  await expectAccessible(page)
})
