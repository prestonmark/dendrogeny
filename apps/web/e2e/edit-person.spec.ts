import { expect, test } from '@playwright/test'
import {
  emptyTree,
  expectAccessible,
  heading,
  importSample,
  openMore,
  signInAs,
  TREE,
} from './fixtures.ts'

let ids: Map<string, string>

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
})

const personPage = (name: string) => `/trees/${TREE.treeId}/people/${ids.get(name) ?? ''}`

test('an editor edits a person, keeping what the form does not show', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(personPage('Silas Quillfeather'))

  await test.step('Edit opens the form, filled from their record', async () => {
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await expect(heading(page, 'Edit Silas Quillfeather')).toBeVisible()
    const name = page.getByRole('group', { name: 'Name', exact: true })
    await expect(name.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Rev.')
    await expect(name.getByRole('textbox', { name: 'Given names' })).toHaveValue('Silas')
    await expect(
      page.getByRole('group', { name: 'Birth' }).getByRole('textbox', { name: 'Date' }),
    ).toHaveValue('MAR 1752')
  })

  await test.step('the Birth date and place boxes line up (#174)', async () => {
    const birth = page.getByRole('group', { name: 'Birth' })
    const date = await birth.getByRole('textbox', { name: 'Date' }).boundingBox()
    const place = await birth.getByRole('textbox', { name: 'Place' }).boundingBox()
    if (!date || !place) throw new Error('The Birth boxes are not on screen')
    if (place.x > date.x) {
      // Side by side, on a wider screen: their tops are level.
      expect(Math.abs(place.y - date.y)).toBeLessThan(1)
    } else {
      // Stacked, on a phone: the place comes after the date.
      expect(place.y).toBeGreaterThan(date.y)
    }
  })

  await test.step('the form fits a narrow phone and passes axe', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
  })

  await test.step('saving a new date and a note shows them on their page', async () => {
    const birth = page.getByRole('group', { name: 'Birth' })
    await birth.getByRole('textbox', { name: 'Date' }).fill('12 March 1752')
    await expect(birth.getByText('Reads as: 12 March 1752')).toBeVisible()
    await page.getByRole('button', { name: 'Add a note' }).click()
    await page
      .getByRole('textbox', { name: /^Note \d+$/ })
      .last()
      .fill('Rang the bells at Easter.')
    await page.getByRole('button', { name: 'Save' }).click()

    await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
    await expect(page.getByText('Your changes are saved.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Life events' })).toContainText('12 March 1752')
    await expect(page.getByText('Rang the bells at Easter.')).toBeVisible()
    // Shown names and facts the form leaves alone are still there.
    await expect(page.getByRole('region', { name: 'Names' })).toContainText(
      'Rev. Silas Quillfeather',
    )
    await expect(page.getByRole('region', { name: 'Facts' })).toContainText('Occupation: Clergyman')
    await expectAccessible(page)
  })
})

test('an editor deletes a person after seeing what else changes', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(personPage('Jonas Marrowdale'))
  await expect(heading(page, 'Jonas Marrowdale')).toBeVisible()

  const dialog = page.getByRole('dialog', { name: 'Delete Jonas Marrowdale?' })
  await test.step('Delete lists the effects and passes axe', async () => {
    await (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
      'They leave their family with Hester Quillfeather, Temperance Marrowdale and Barnaby Marrowdale.',
    )
    await expectAccessible(page)
  })

  await test.step('Cancel closes it, and Escape does too', async () => {
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  await test.step('confirming opens the tree, saying so, and their page is gone', async () => {
    await (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }).click()
    await dialog.getByRole('button', { name: 'Delete Jonas Marrowdale' }).click()
    await expect(page.getByText('Jonas Marrowdale has been deleted.')).toBeVisible()
    await page.goto(personPage('Jonas Marrowdale'))
    await expect(heading(page, 'Person not found')).toBeVisible()
  })
})

test('a viewer can neither edit nor delete', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(personPage('Silas Quillfeather'))
  await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0)
  await expect(
    (await openMore(page)).getByRole('button', { name: 'Delete', exact: true }),
  ).toHaveCount(0)
  await page.goto(`${personPage('Silas Quillfeather')}/edit`)
  await expect(
    page.getByText('Only editors and owners can edit people in this tree.'),
  ).toBeVisible()
})
