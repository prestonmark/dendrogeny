import { JPEG, PDF } from '@dendrogeny/domain/made-up-files'
import { expect, test, type Page } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  signInAs,
  TREE,
} from './fixtures.ts'

// All of a tree's photos, and photos of families and sources (#242), against the real API and
// storage. Made-up files.

const HEADING = 'Photos and documents'
const SILAS = 'Silas Quillfeather'
const TEMPERANCE = 'Temperance Marrowdale'

let ids: Map<string, string>
const pageOf = (name: string) => `/trees/${TREE.treeId}/people/${ids.get(name) ?? ''}`
const everything = (page: Page) => page.getByRole('list', { name: HEADING })
const file = (name: string, bytes: Uint8Array) => ({
  name,
  mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
  buffer: Buffer.from(bytes),
})

async function fits(page: Page, width: number) {
  const scrolls = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(scrolls).toBeLessThanOrEqual(width)
}

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

test('members look through all photos, and an editor links them to a family and a source', async ({
  page,
  browser,
}) => {
  await signInAs(page, 'editor')

  await test.step('from the Tree menu, to a tree with none yet', async () => {
    await page.goto(`/trees/${TREE.treeId}`)
    await openMenu(page, 'Tree')
    await page.getByRole('link', { name: HEADING }).click()
    await expect(heading(page, HEADING)).toBeVisible()
    await expect(page.getByText('This tree has no photos or documents yet.')).toBeVisible()
    await expectAccessible(page)
  })

  const wedding = page.getByRole('group', { name: 'wedding.jpg' })
  const register = page.getByRole('group', { name: 'register.pdf' })
  let source = ''
  await test.step('adding one of a family, one of a source, and one of no one', async () => {
    await page.getByRole('link', { name: 'Add photos or documents' }).click()
    await page
      .getByLabel('Choose photos or PDFs')
      .setInputFiles([file('wedding.jpg', JPEG), file('register.pdf', PDF), file('who.jpg', JPEG)])
    await wedding.getByLabel('Title').fill('The wedding')
    await wedding.getByLabel('Date').fill('1773')
    await wedding.getByRole('button', { name: 'Link a family or source' }).click()
    await wedding.getByLabel('Link a family').fill('Temperance')
    await page.getByRole('option', { name: new RegExp(`${SILAS} and ${TEMPERANCE}`) }).click()

    await register.getByLabel('Title').fill('Register page')
    await register.getByRole('button', { name: 'Link a family or source' }).click()
    await register.getByLabel('Link a source').fill('a')
    const option = page.getByRole('option').first()
    source = (await option.innerText()).trim()
    await option.click()
    await expect(register.getByRole('button', { name: `Unlink ${source}` })).toBeVisible()
    await expectAccessible(page)
    const before = page.viewportSize()
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page, 360)
    if (before) await page.setViewportSize(before)
    await page.getByRole('button', { name: 'Add 3 files' }).click()
    await expect(page.getByText('2 photos and 1 document added.')).toBeVisible()
  })

  await test.step('they are all listed, newest first', async () => {
    const items = everything(page).getByRole('listitem')
    await expect(items).toHaveCount(3)
    await expect(items.nth(1)).toContainText('Register page')
    await expect(items.nth(2)).toContainText('The wedding')
    await expectAccessible(page)
  })

  await test.step('a viewer narrows, sorts and searches them', async () => {
    const context = await browser.newContext()
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer')
    await viewer.goto(`/trees/${TREE.treeId}/media`)
    const items = everything(viewer).getByRole('listitem')
    await expect(items).toHaveCount(3)
    await viewer.getByLabel('Sort by').selectOption('Date taken, oldest first')
    await expect(items.first()).toContainText('The wedding')
    await viewer.getByLabel('Show').selectOption('Linked to no one')
    await expect(items).toHaveCount(1)
    await viewer.getByLabel('Show').selectOption('Everything')
    await viewer.getByRole('searchbox').fill('temperance')
    await expect(items).toHaveCount(1)
    await expect(items).toContainText('The wedding')
    await expect(viewer.getByRole('link', { name: /^Add/ })).toHaveCount(0)
    await expectAccessible(viewer)
    await viewer.setViewportSize({ width: 360, height: 780 })
    await fits(viewer, 360)

    await items.getByRole('link').click()
    await expect(heading(viewer, 'The wedding')).toBeVisible()
    await expectAccessible(viewer)
    await viewer.getByRole('link', { name: 'Back to all photos and documents' }).click()
    await expect(viewer.getByRole('searchbox')).toHaveValue('temperance')
    await expect(items).toHaveCount(1)
    await context.close()
  })

  await test.step('the family’s shows on both partners’ pages, with that family', async () => {
    for (const [person, other] of [
      [SILAS, TEMPERANCE],
      [TEMPERANCE, SILAS],
    ] as const) {
      await page.goto(pageOf(person))
      await expect(
        page.getByRole('list', { name: `Photos and documents with ${other}` }),
      ).toContainText('The wedding')
      await expectAccessible(page)
    }
  })

  await test.step('the one of no one can be given someone, then unlinked again', async () => {
    await page.goto(`/trees/${TREE.treeId}/media`)
    await everything(page).getByRole('link').first().click()
    await page.getByRole('link', { name: 'Edit' }).click()
    await page.getByLabel('Who is in it?').fill('Silas')
    await page.getByRole('option', { name: new RegExp(`^${SILAS}`) }).click()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Your changes are saved.')).toBeVisible()
    await expect(page.getByRole('list', { name: 'In this photo' })).toContainText(SILAS)
    await page.getByRole('link', { name: 'Edit' }).click()
    await page.getByRole('button', { name: `Unlink ${SILAS}` }).click()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('No one is linked to it.')).toBeVisible()
  })
})

test('a source’s documents show with its citations (#242)', async ({ page, request }) => {
  await signInAs(page, 'editor')
  const api = `http://127.0.0.1:3101/api/trees/${TREE.treeId}`
  const headers = { 'x-test-user': 'local-editor' }
  // Whichever source of the sample someone cites, and who.
  let cited: { personId: string; title: string } | undefined
  const { sources } = (await (await request.get(`${api}/sources`, { headers })).json()) as {
    sources: { id: string; title: string }[]
  }
  for (const personId of ids.values()) {
    const text = await (await request.get(`${api}/people/${personId}`, { headers })).text()
    const source = sources.find((each) => text.includes(each.id))
    if (source) {
      cited = { personId, title: source.title }
      break
    }
  }
  if (!cited) throw new Error('The sample cites no source')

  await page.goto(`/trees/${TREE.treeId}/media/new`)
  await page.getByLabel('Choose photos or PDFs').setInputFiles([file('register.pdf', PDF)])
  const card = page.getByRole('group', { name: 'register.pdf' })
  await card.getByLabel('Title').fill('Register page')
  await card.getByRole('button', { name: 'Link a family or source' }).click()
  await card.getByLabel('Link a source').fill(cited.title)
  await page.getByRole('option', { name: cited.title }).first().click()
  await page.getByRole('button', { name: 'Add 1 file' }).click()
  await expect(page.getByText('1 document added.')).toBeVisible()

  await page.goto(`/trees/${TREE.treeId}/people/${cited.personId}`)
  const list = page
    .getByRole('region', { name: 'Sources' })
    .getByRole('list', { name: `Photos and documents of ${cited.title}` })
  await expect(list).toContainText('Register page')
  await expectAccessible(page)
})
