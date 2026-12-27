import { expect, test } from '@playwright/test'
import { emptyTree, expectAccessible, heading, signInAs, TREE } from './fixtures.ts'

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
})

test('an editor starts an empty tree by adding the first person', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}`)

  await test.step('the empty tree asks for the first person', async () => {
    await expect(page.getByText('This tree is empty.')).toBeVisible()
    await page.getByRole('link', { name: 'Add the first person' }).click()
    await expect(heading(page, 'Add the first person')).toBeVisible()
  })

  await test.step('the form reads the date back, fits a narrow phone and passes axe', async () => {
    const name = page.getByRole('group', { name: 'Name', exact: true })
    await name.getByRole('textbox', { name: 'Given names' }).fill('Hazel')
    await name.getByRole('textbox', { name: 'Surname', exact: true }).fill('Brightwater')
    await page.getByRole('group', { name: 'Sex' }).getByRole('radio', { name: 'Female' }).check()
    const birth = page.getByRole('group', { name: 'Birth' })
    await birth.getByRole('textbox', { name: 'Date' }).fill('c. 1850')
    await expect(birth.getByText('Reads as: about 1850')).toBeVisible()
    await birth.getByRole('textbox', { name: 'Place' }).fill('Little Fenwick')
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
  })

  await test.step('saving opens the tree on them, and offers "This is me"', async () => {
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(
      page.getByRole('group', { name: 'Family tree centered on Hazel Brightwater' }),
    ).toBeVisible()
    await expect(page.getByText('Hazel Brightwater is in the tree.')).toBeVisible()
    await page.getByRole('button', { name: 'This is me' }).click()
    await expect(page.getByText('This is you.')).toBeVisible()
    await expectAccessible(page)
  })
})

test('a viewer sees that the tree is empty, and no form', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  await expect(page.getByText('This tree is empty.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Add the first person' })).toHaveCount(0)
})
