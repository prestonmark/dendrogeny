import { expect, test } from '@playwright/test'
import { emptyTree, expectAccessible, heading, importSample, signInAs, TREE } from './fixtures.ts'

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

test('a member opens a person from the tree, follows a family link and says "This is me"', async ({
  page,
}) => {
  await signInAs(page, 'viewer')

  await test.step('Enter on the center of the tree opens their page', async () => {
    await page.goto(`/trees/${TREE.treeId}?person=${ids.get('Silas Quillfeather') ?? ''}`)
    const tree = page.getByRole('group', { name: /^Family tree centered on/ })
    await tree.locator('[aria-current="true"]').focus()
    await page.keyboard.press('Enter')
    await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
  })

  await test.step('it shows their names, timeline, facts and family', async () => {
    await expect(page.getByRole('region', { name: 'Names' })).toContainText(
      'Rev. Silas Quillfeather',
    )
    const events = page.getByRole('region', { name: 'Life events' })
    await expect(events).toContainText('March 1752')
    await expect(events).toContainText('Age about 68')
    await expect(page.getByRole('region', { name: 'Facts' })).toContainText('Occupation: Clergyman')
    await expectAccessible(page)
  })

  await test.step('a family link opens a relative', async () => {
    await page
      .getByRole('region', { name: 'Family' })
      .getByRole('link', { name: /^Abel Quillfeather/ })
      .click()
    await expect(heading(page, 'Abel Quillfeather')).toBeVisible()
  })

  await test.step('"This is me" links the member to them, and stays after a reload', async () => {
    await page.getByRole('button', { name: 'This is me' }).click()
    await expect(page.getByText('This is you.')).toBeVisible()
    await page.reload()
    await expect(heading(page, 'Abel Quillfeather')).toBeVisible()
    await expect(page.getByText('This is you.')).toBeVisible()
    await expect(page.getByRole('button', { name: "This isn't me" })).toBeVisible()
  })

  await test.step('it fits a 360 pixel wide screen', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
  })
})
