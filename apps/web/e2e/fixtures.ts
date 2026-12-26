import AxeBuilder from '@axe-core/playwright'
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { E2E_SIGNED_IN_KEY, E2E_USER_KEY, TEST_SITE } from '../src/testing/e2e-sign-in.ts'

/** The local API the tests start (playwright.config.ts), for setting up data directly. */
export const API_URL = 'http://127.0.0.1:3101'

/** The local server's sample tree and its made-up members (apps/api/src/local/seed.ts). */
export const TREE = { treeId: '00000000-0000-4000-8000-000000000001', name: 'Sample tree' }
export const USERS = { owner: 'local-owner', editor: 'local-editor', viewer: 'local-viewer' }
export type Role = keyof typeof USERS

export const SITE_NAME = TEST_SITE.siteName

/** The made-up family: 40 people, 15 families and 3 sources. */
export const SAMPLE_FILE = new URL(
  '../../../fixtures/synthetic/sample-family-5.5.1.ged',
  import.meta.url,
).pathname

/**
 * Chooses who the test sign-in signs in as, before the page loads. Signed in by default; with
 * `signedIn: false` the test presses Sign in itself. Set once per tab, so signing out lasts.
 */
export async function signInAs(page: Page, role: Role, { signedIn = true } = {}) {
  await page.addInitScript(
    ({ userKey, signedInKey, user, signIn }) => {
      if (sessionStorage.getItem('e2e:prepared') !== null) return
      sessionStorage.setItem('e2e:prepared', '1')
      sessionStorage.setItem(userKey, user)
      if (signIn) sessionStorage.setItem(signedInKey, '1')
    },
    { userKey: E2E_USER_KEY, signedInKey: E2E_SIGNED_IN_KEY, user: USERS[role], signIn: signedIn },
  )
}

/** The page's heading, which every page has once. */
export function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name })
}

/**
 * Checks the page with axe for WCAG 2.2 A and AA problems, failing on serious or critical
 * ones, in whichever colour scheme the project uses (ADR 0010).
 */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const serious = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target.join(' ')) }))
  expect(serious).toEqual([])
}

/** Empties the sample tree through the API, so each test starts from the same place. */
export async function emptyTree(request: APIRequestContext) {
  const response = await request.post(`${API_URL}/api/trees/${TREE.treeId}/clears`, {
    headers: { 'x-test-user': USERS.owner },
    data: { confirm: TREE.name },
  })
  // The local server clears within the request, so the tree is empty when it answers.
  expect(response.status()).toBe(202)
}
