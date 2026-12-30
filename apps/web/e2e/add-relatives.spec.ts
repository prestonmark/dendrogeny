import { expect, test, type Page } from '@playwright/test'
import { emptyTree, expectAccessible, heading, signInAs, TREE } from './fixtures.ts'

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
})

/** Fills in the name on the person form, then saves. */
async function nameAndSave(page: Page, given: string, surname: string) {
  const name = page.getByRole('group', { name: 'Name', exact: true })
  await name.getByRole('textbox', { name: 'Given names' }).fill(given)
  await name.getByRole('textbox', { name: 'Surname', exact: true }).fill(surname)
  await page.getByRole('button', { name: 'Save' }).click()
}

test('an editor grows a tree from one person: parents, a partner and a child', async ({ page }) => {
  await signInAs(page, 'editor')
  await page.goto(`/trees/${TREE.treeId}/people/new`)
  await nameAndSave(page, 'Hazel', 'Brightwater')
  await expect(page.getByText('Hazel Brightwater is in the tree.')).toBeVisible()
  // The tree opens on whoever was just added.
  const hazel = `/trees/${TREE.treeId}/people/${new URL(page.url()).searchParams.get('person') ?? ''}`
  const openHazel = async () => {
    await page.goto(hazel)
    await expect(heading(page, 'Hazel Brightwater')).toBeVisible()
  }

  await test.step('a placeholder in the tree adds a parent', async () => {
    await page.getByRole('button', { name: 'Add a parent of Hazel Brightwater' }).first().click()
    await expect(heading(page, 'Add a parent of Hazel Brightwater')).toBeVisible()
    await expectAccessible(page)
    await nameAndSave(page, 'Oak', 'Brightwater')
    await expect(page.getByText('Oak Brightwater is in the tree.')).toBeVisible()
  })

  await test.step('the person page adds the other parent, beside the first', async () => {
    await openHazel()
    await page
      .getByRole('region', { name: 'Family' })
      .getByRole('link', { name: 'Add a parent' })
      .click()
    await expect(page.getByRole('radio', { name: 'Alongside Oak Brightwater' })).toBeChecked()
    await nameAndSave(page, 'Elm', 'Brightwater')
    await expect(page.getByText('Elm Brightwater is in the tree.')).toBeVisible()
  })

  await test.step('then a partner, and a child with them', async () => {
    await openHazel()
    await page.getByRole('link', { name: 'Add a partner' }).click()
    await nameAndSave(page, 'Rowan', 'Quince')
    await expect(page.getByText('Rowan Quince is in the tree.')).toBeVisible()

    await openHazel()
    // Under Rowan's row in the Family section, so their family is chosen (#175).
    await page.getByRole('link', { name: 'Add a child with Rowan Quince' }).click()
    await expect(heading(page, 'Add a child of Hazel Brightwater')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'With Rowan Quince' })).toBeChecked()
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
    await nameAndSave(page, 'Willow', 'Quince')
    await expect(page.getByText('Willow Quince is in the tree.')).toBeVisible()
  })

  await test.step('a second child, from the Family section on a phone', async () => {
    await openHazel()
    await page.getByRole('link', { name: 'Add a child with Rowan Quince' }).click()
    await expect(page.getByRole('radio', { name: 'With Rowan Quince' })).toBeChecked()
    await nameAndSave(page, 'Wren', 'Quince')
    await expect(page.getByText('Wren Quince is in the tree.')).toBeVisible()
  })

  await test.step('her page shows them all as family, children beneath their parent', async () => {
    for (const size of [
      { width: 1280, height: 720 },
      { width: 360, height: 780 },
    ]) {
      await page.setViewportSize(size)
      await openHazel()
      const family = page.getByRole('region', { name: 'Family' })
      for (const name of [
        'Oak Brightwater',
        'Elm Brightwater',
        'Rowan Quince',
        'Willow Quince',
        'Wren Quince',
      ]) {
        await expect(family).toContainText(name)
      }
      const box = async (name: string) => {
        const found = await family.getByRole('link', { name, exact: true }).boundingBox()
        if (!found) throw new Error(`${name} is not on screen`)
        return found
      }
      const rowan = await box('Rowan Quince')
      const willow = await box('Willow Quince')
      const wren = await box('Wren Quince')
      // Indented beneath Rowan, one per line.
      expect(willow.x).toBeGreaterThan(rowan.x)
      expect(willow.y).toBeGreaterThan(rowan.y)
      expect(wren.x).toBeCloseTo(willow.x, 0)
      expect(wren.y).toBeGreaterThan(willow.y)
      await expectAccessible(page)
    }
  })
})
