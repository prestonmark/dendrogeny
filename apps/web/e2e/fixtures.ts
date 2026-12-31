import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import AxeBuilder from '@axe-core/playwright'
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { E2E_SIGNED_IN_KEY, E2E_USER_KEY, TEST_SITE } from '../src/testing/e2e-sign-in.ts'

/** The local API the tests start (playwright.config.ts), for setting up data directly. */
export const API_URL = 'http://127.0.0.1:3101'

/** The local server's sample tree and its made-up members (apps/api/src/local/seed.ts). */
export const TREE = { treeId: '00000000-0000-4000-8000-000000000001', name: 'Sample tree' }
export const USERS = { owner: 'local-owner', editor: 'local-editor', viewer: 'local-viewer' }
/** The made-up addresses the local server's accounts have (apps/api/src/local/seed.ts). */
export const EMAILS = {
  owner: 'owner@example.com',
  editor: 'editor@example.com',
  viewer: 'viewer@example.com',
}
export type Role = keyof typeof USERS

export const SITE_NAME = TEST_SITE.siteName
export const CREATOR_NAME = TEST_SITE.creatorName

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
  await signInAsUser(page, USERS[role], { signedIn })
}

/** As signInAs, for any user ID, such as someone invited during the test. */
export async function signInAsUser(page: Page, userId: string, { signedIn = true } = {}) {
  await page.addInitScript(
    ({ userKey, signedInKey, user, signIn }) => {
      if (sessionStorage.getItem('e2e:prepared') !== null) return
      sessionStorage.setItem('e2e:prepared', '1')
      sessionStorage.setItem(userKey, user)
      if (signIn) sessionStorage.setItem(signedInKey, '1')
    },
    { userKey: E2E_USER_KEY, signedInKey: E2E_SIGNED_IN_KEY, user: userId, signIn: signedIn },
  )
}

/**
 * The page's heading, which every page has once. A string must match all of it: otherwise
 * "Family tree" also finds "Your family trees", which / shows before going to your only tree.
 */
export function heading(page: Page, name: string | RegExp) {
  return page.getByRole('heading', { level: 1, name, exact: true })
}

/**
 * Waits until the family tree stops moving, if the page has one: recentering glides. Until
 * then its boxes can't be measured, by a test or by axe.
 */
export async function treeAtRest(page: Page) {
  const position = () =>
    page
      .locator('[data-viewport]')
      .evaluateAll((drawings) => drawings.map((drawing) => drawing.getAttribute('transform')))
  await expect
    .poll(async () => {
      const before = await position()
      if (before.length === 0) return true
      await page.waitForTimeout(100)
      return isDeepStrictEqual(before, await position())
    })
    .toBe(true)
}

/**
 * Opens a header menu (#172) and gives its list: Tree inside a tree, the profile menu (Your
 * account), or Admin. On a phone the Admin links are a group in the profile menu instead.
 */
export async function openMenu(page: Page, name: 'Tree' | 'Your account' | 'Admin') {
  const header = page.getByRole('banner')
  const adminButton = header.getByRole('button', { name: 'Admin', exact: true })
  if (name === 'Admin' && !(await adminButton.isVisible())) {
    await header.getByRole('button', { name: 'Your account', exact: true }).click()
    const group = page
      .getByRole('list', { name: 'Your account', exact: true })
      .getByRole('list', { name: 'Admin', exact: true })
    await expect(group).toBeVisible()
    return group
  }
  await header.getByRole('button', { name, exact: true }).click()
  const list = page.getByRole('list', { name, exact: true })
  await expect(list).toBeVisible()
  return list
}

/** Opens the person page's More menu (#176) and gives its list. */
export async function openMore(page: Page) {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const list = page.getByRole('list', { name: 'More actions' })
  await expect(list).toBeVisible()
  return list
}

/**
 * Checks the page with axe for WCAG 2.2 A and AA problems, failing on serious or critical
 * ones, in whichever colour scheme the project uses (ADR 0010).
 *
 * Waits for the family tree to stop gliding first, so that what's measured is what's there.
 */
export async function expectAccessible(page: Page, { include }: { include?: string } = {}) {
  await treeAtRest(page)
  const builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
  ])
  // `include` checks one part of the page, such as an open menu, on its own.
  if (include !== undefined) builder.include(include)
  const results = await builder.analyze()
  const serious: { id: string; targets: string[] }[] = []
  for (const { id, impact, nodes } of results.violations) {
    if (impact !== 'serious' && impact !== 'critical') continue
    const targets: string[] = []
    for (const node of nodes) {
      const target = node.target.join(' ')
      if (id === 'label-content-name-mismatch' && (await isCutOff(page, target))) continue
      targets.push(target)
    }
    if (targets.length > 0) serious.push({ id, targets })
  }
  expect(serious).toEqual([])
}

/**
 * Whether something is partly outside what it scrolls or moves in, as a person's box can be at
 * the edge of the family tree. axe compares a box's name with only the lines of it in view, so
 * with a short middle line out of view the name looks wrong though it isn't. Which boxes the
 * edge cuts depends on who the tree opens on, and so on the random IDs of an import.
 */
async function isCutOff(page: Page, target: string): Promise<boolean> {
  return page.locator(target).evaluate((element) => {
    const box = element.getBoundingClientRect()
    for (let outer = element.parentElement; outer; outer = outer.parentElement) {
      if (getComputedStyle(outer).overflow !== 'hidden') continue
      const frame = outer.getBoundingClientRect()
      return (
        box.left < frame.left ||
        box.right > frame.right ||
        box.top < frame.top ||
        box.bottom > frame.bottom
      )
    }
    return false
  })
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

/**
 * Imports the sample family into the emptied tree through the API and its real upload link,
 * as the owner. Returns the IDs of the people, by name.
 */
export async function importSample(request: APIRequestContext): Promise<Map<string, string>> {
  const owner = { 'x-test-user': USERS.owner }
  const file = await readFile(SAMPLE_FILE)
  const started = await request.post(`${API_URL}/api/trees/${TREE.treeId}/imports`, {
    headers: owner,
    data: { size: file.length },
  })
  expect(started.status()).toBe(201)
  const { upload } = (await started.json()) as {
    upload: { url: string; fields: Record<string, string> }
  }
  // The local server runs the import as part of the upload, as the bucket's event does.
  const uploaded = await request.post(upload.url, {
    multipart: {
      ...upload.fields,
      file: { name: 'sample.ged', mimeType: 'text/plain', buffer: file },
    },
  })
  expect(uploaded.status()).toBe(204)

  const graph = await request.get(`${API_URL}/api/trees/${TREE.treeId}/graph`, { headers: owner })
  const { people } = (await graph.json()) as { people: { id: string; name: string }[] }
  return new Map(people.map((person) => [person.name, person.id]))
}

/** Says which person a member is ("This is me"), through the API. */
export async function setMyPerson(request: APIRequestContext, role: Role, personId: string) {
  const response = await request.put(`${API_URL}/api/trees/${TREE.treeId}/my-person`, {
    headers: { 'x-test-user': USERS[role] },
    data: { personId },
  })
  expect(response.status()).toBe(200)
}

/**
 * Deletes every tree the local owner has created besides the sample tree, so specs that
 * create trees leave the owner with one, as other specs expect.
 */
export async function deleteCreatedTrees(request: APIRequestContext) {
  const owner = { 'x-test-user': USERS.owner }
  const me = await request.get(`${API_URL}/api/me`, { headers: owner })
  const { trees } = (await me.json()) as { trees: { treeId: string; name: string }[] }
  for (const tree of trees.filter((each) => each.treeId !== TREE.treeId)) {
    // The local server deletes within the request.
    const response = await request.post(`${API_URL}/api/trees/${tree.treeId}/deletions`, {
      headers: owner,
      data: { confirm: tree.name },
    })
    expect(response.status()).toBe(202)
  }
}
