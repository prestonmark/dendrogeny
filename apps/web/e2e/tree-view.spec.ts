import { expect, test, type Locator, type Page } from '@playwright/test'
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

/**
 * Drags the tree, as with a finger or mouse, until `box` is wholly in view. The tree opens at
 * its usual size, where grandparents can be outside the view, most of all on a phone.
 */
async function dragIntoView(page: Page, tree: Locator, box: Locator) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const frame = await tree.boundingBox()
    const target = await box.boundingBox()
    if (!frame || !target) throw new Error('The tree is not drawn')
    const inside =
      target.x >= frame.x &&
      target.y >= frame.y &&
      target.x + target.width <= frame.x + frame.width &&
      target.y + target.height <= frame.y + frame.height
    if (inside) return
    const limit = (value: number, size: number) => Math.max(-size / 3, Math.min(size / 3, value))
    const start = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
    const dx = limit(start.x - (target.x + target.width / 2), frame.width)
    const dy = limit(start.y - (target.y + target.height / 2), frame.height)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + dx, start.y + dy, { steps: 5 })
    await page.mouse.up()
  }
  throw new Error('Dragging did not bring the box into view')
}

test.beforeEach(async ({ request }) => {
  await emptyTree(request)
  ids = await importSample(request)
  // The viewer is Abel, whose parents Silas and Temperance were first cousins.
  await setMyPerson(request, 'viewer', ids.get('Abel Quillfeather') ?? '')
})

test('a member explores the tree from themselves to a grandparent and their page', async ({
  page,
}) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const tree = page.getByRole('group', { name: /^Family tree centred on/ })
  const centre = tree.locator('[aria-current="true"]')

  await test.step('it opens on the member ("This is me")', async () => {
    await expect(tree).toHaveAccessibleName('Family tree centred on Abel Quillfeather')
    await expect(centre).toHaveAccessibleName(/^Abel Quillfeather/)
    await expectAccessible(page)
  })

  await test.step('dragging to a grandparent and tapping them centres the tree on them', async () => {
    const grandparent = tree.getByRole('button', { name: /^Nathaniel Quillfeather/ })
    await dragIntoView(page, tree, grandparent)
    await grandparent.click()
    await expect(centre).toHaveAccessibleName(/^Nathaniel Quillfeather/)
    await expect(page).toHaveURL(
      new RegExp(`person=${ids.get('Nathaniel Quillfeather') ?? 'missing'}`),
    )
  })

  await test.step('the buttons zoom in and out, and centre the tree again', async () => {
    const viewport = tree.locator('[data-viewport]')
    const scale = async () =>
      Number(/scale\(([\d.]+)\)/.exec((await viewport.getAttribute('transform')) ?? '')?.[1])
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(scale).toBeGreaterThan(1)
    await page.getByRole('button', { name: 'Centre the tree' }).click()
    await expect.poll(scale).toBe(1)
  })

  await test.step('Enter on a box opens that person page', async () => {
    await centre.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(heading(page, /Quillfeather/)).toBeVisible()
    await expect(page).toHaveURL(/\/people\//)
  })

  await test.step('Back returns to the tree, centred where it was', async () => {
    await page.goBack()
    await expect(centre).toHaveAccessibleName(/^Nathaniel Quillfeather/)
  })
})
