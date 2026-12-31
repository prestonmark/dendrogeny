import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  API_URL,
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMenu,
  signInAs,
  TREE,
  USERS,
} from './fixtures.ts'

// Merging a file into a tree with people in it (#203), from Manage this tree to the report.
// Made-up people: the sample family's own download, with two more people and a changed date.

/** The tree's download, as another program might give it back. */
async function changedDownload(request: APIRequestContext): Promise<Buffer> {
  const exported = await request.post(`${API_URL}/api/trees/${TREE.treeId}/exports`, {
    headers: { 'x-test-user': USERS.owner },
  })
  expect(exported.status()).toBe(200)
  const { url } = (await exported.json()) as { url: string }
  const text = (await (await request.get(url)).body()).toString('utf8')
  const silas = /(1 NAME [^\n]*Silas \/Quillfeather\/\n(?:[1-9] [^\n]*\n)*?1 BIRT\n2 DATE )MAR 1752/
  expect(text).toMatch(silas)
  return Buffer.from(
    text
      .replace(silas, '$1MAR 1749')
      .replace(
        /0 TRLR\s*$/,
        [
          '0 @N1@ INDI',
          '1 NAME Bramble /Thistlewood/',
          '1 SEX F',
          '1 FAMS @N3@',
          '0 @N2@ INDI',
          '1 NAME Tansy /Thistlewood/',
          '1 FAMC @N3@',
          '0 @N3@ FAM',
          '1 WIFE @N1@',
          '1 CHIL @N2@',
          '0 TRLR',
          '',
        ].join('\n'),
      ),
  )
}

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  await importSample(request)
})

test('the owner reviews a file, accepts the sure matches and applies it', async ({
  page,
  request,
}) => {
  const file = await changedDownload(request)
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}/manage`)

  await test.step('the file is compared with the tree', async () => {
    await expect(page.getByText(/compared with the people already in this tree/)).toBeVisible()
    await page
      .getByLabel('GEDCOM file', { exact: true })
      .setInputFiles({ name: 'family.ged', mimeType: 'text/plain', buffer: file })
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await expect(heading(page, 'Review import')).toBeVisible()
    const found = page.getByRole('table', { name: '42 people in the file' })
    await expect(found.getByRole('row', { name: 'Almost certainly in the tree 40' })).toBeVisible()
    await expect(found.getByRole('row', { name: 'New 2' })).toBeVisible()
    await expect(found.getByRole('row', { name: 'With facts that differ 1' })).toBeVisible()
  })

  await test.step('those who differ come first, beside the person in the tree', async () => {
    const silas = page.getByRole('group').first()
    await expect(silas).toContainText('Silas Quillfeather')
    await expect(silas).toContainText('March 1749 in the file, March 1752 in the tree')
    await silas.getByRole('button', { name: 'Compare all details' }).click()
    await expect(silas.getByRole('row', { name: /^Events/ })).toContainText('March 1749')
    await expectAccessible(page)
  })

  await test.step('leaving and coming back keeps what was decided', async () => {
    const sure = page.getByRole('region', { name: 'Almost certainly in the tree' })
    await sure.getByRole('button', { name: 'Accept all of these' }).click()
    const last = page.getByRole('region', { name: 'Apply' })
    await expect(last).toContainText('40 people will be merged. 2 people will be added as new.')
    await (await openMenu(page, 'Tree')).getByRole('link', { name: 'Manage this tree' }).click()
    await expect(page.getByText(/^A file is waiting for your review until/)).toBeVisible()
    await expectAccessible(page)
    await page.getByRole('link', { name: 'Review import' }).click()
    await expect(last).toContainText('40 people will be merged.')
  })

  await test.step('applying gives a report, which leads to who differed', async () => {
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(heading(page, 'Import finished')).toBeVisible()
    const changed = page.getByRole('table', { name: 'What changed in the tree' })
    await expect(changed.getByRole('row', { name: 'People merged 40' })).toBeVisible()
    await expect(changed.getByRole('row', { name: 'New people 2' })).toBeVisible()
    await expectAccessible(page)
    const differed = page.getByRole('region', { name: 'Facts that differed' })
    await differed.getByRole('link', { name: 'Silas Quillfeather' }).click()
    await expect(heading(page, /Silas Quillfeather/)).toBeVisible()
    await expect(page.getByText(/March 1752/).first()).toBeVisible()
  })

  await test.step('the new people are in the tree', async () => {
    const graph = await request.get(`${API_URL}/api/trees/${TREE.treeId}/graph`, {
      headers: { 'x-test-user': USERS.owner },
    })
    const { people } = (await graph.json()) as { people: { id: string; name: string }[] }
    expect(people).toHaveLength(42)
    const tansy = people.find(({ name }) => name === 'Tansy Thistlewood')
    await page.goto(`/trees/${TREE.treeId}/people/${tansy?.id ?? ''}`)
    await expect(heading(page, /Tansy Thistlewood/)).toBeVisible()
    await expect(page.getByRole('link', { name: /Bramble Thistlewood/ }).first()).toBeVisible()
  })
})
