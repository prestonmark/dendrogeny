import { expect, test } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  setMyPerson,
  signInAs,
  TREE,
} from './fixtures.ts'

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
  // The viewer is Abel, whose first cousin is Oswin.
  await setMyPerson(request, 'viewer', ids.get('Abel Quillfeather') ?? '')
})

test('a member asks how they are related to a cousin, from the cousin’s page', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}/people/${ids.get('Oswin Marrowdale') ?? ''}`)
  await expect(heading(page, 'Oswin Marrowdale')).toBeVisible()

  await test.step('"How are we related?" names the relationship and its path', async () => {
    await page.getByRole('link', { name: 'How are we related?' }).click()
    await expect(heading(page, 'How are we related?')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'First person' })).toHaveValue(
      'Abel Quillfeather',
    )
    const results = page.getByRole('region', { name: 'How they are related' })
    await expect(
      results.getByText("Oswin Marrowdale is Abel Quillfeather's first cousin."),
    ).toBeVisible()
    await expect(results.getByRole('list', { name: 'Path' }).first()).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('swapping puts both people in the address the other way round', async () => {
    await page.getByRole('button', { name: 'Swap' }).click()
    await expect(page).toHaveURL(new RegExp(`a=${ids.get('Oswin Marrowdale') ?? 'missing'}`))
    await expect(
      page.getByText("Abel Quillfeather is Oswin Marrowdale's first cousin."),
    ).toBeVisible()
  })

  await test.step('the page fits a narrow phone', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
  })
})
