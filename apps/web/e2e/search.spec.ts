import { expect, test } from '@playwright/test'
import { emptyTree, expectAccessible, heading, importSample, signInAs, TREE } from './fixtures.ts'

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  await importSample(request)
})

test('a member finds someone by part of their name and opens their page', async ({
  page,
  isMobile,
}) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const box = page.getByRole('combobox', { name: 'Search people' })

  if (isMobile) {
    await test.step('on a phone, the search fills the screen', async () => {
      await box.tap()
      const viewport = page.viewportSize()
      const search = await page.getByRole('search').boundingBox()
      expect(search?.width).toBe(viewport?.width)
      expect(search?.height).toBe(viewport?.height)
    })
  }

  await test.step('typing without accents finds a name with them', async () => {
    await box.fill('zoe lark')
    await expect(page.getByRole('option', { name: /^Zoë de Larkspur/ })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('choosing the match opens their page', async () => {
    if (isMobile) await page.getByRole('option', { name: /^Zoë de Larkspur/ }).tap()
    else await box.press('Enter')
    await expect(heading(page, 'Zoë de Larkspur')).toBeVisible()
  })
})

test('the arrow keys and Escape work the list', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Phones have no arrow keys')
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const box = page.getByRole('combobox', { name: 'Search people' })
  await box.fill('quillfeather')
  const options = page.getByRole('option')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await box.press('ArrowDown')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await box.press('Escape')
  await expect(page.getByRole('listbox')).toBeHidden()
  await expect(box).toHaveValue('quillfeather')
})
