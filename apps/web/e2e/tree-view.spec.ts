import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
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
  // Recentering glides, so wait until the drawing stops moving before measuring.
  const viewport = tree.locator('[data-viewport]')
  await expect
    .poll(async () => {
      const before = await viewport.getAttribute('transform')
      await page.waitForTimeout(100)
      return before === (await viewport.getAttribute('transform'))
    })
    .toBe(true)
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
  isMobile,
}) => {
  await signInAs(page, 'viewer')
  // The Hourglass, where his two wives sit either side of him (#154).
  await page.goto(`/trees/${TREE.treeId}?view=hourglass`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  const center = tree.locator('[aria-current="true"]')

  await test.step('it opens on the member ("This is me")', async () => {
    await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
    await expect(center).toHaveAccessibleName(/^Abel Quillfeather/)
    await expectAccessible(page)
  })

  await test.step('dragging to a grandparent and tapping them centers the tree on them', async () => {
    const grandparent = tree.getByRole('button', { name: /^Nathaniel Quillfeather/ })
    await dragIntoView(page, tree, grandparent)
    await grandparent.click()
    await expect(center).toHaveAccessibleName(/^Nathaniel Quillfeather/)
    await expect(page).toHaveURL(
      new RegExp(`person=${ids.get('Nathaniel Quillfeather') ?? 'missing'}`),
    )
  })

  await test.step('his two wives sit on either side of him, each with her children on her side (#154)', async () => {
    const left = async (name: RegExp) => {
      const found = await tree.getByRole('button', { name }).boundingBox()
      if (!found) throw new Error(`${String(name)} is not drawn`)
      return found.x
    }
    const nathaniel = await left(/^Nathaniel Quillfeather/)
    const first = await left(/^Charity /)
    const second = await left(/^Rosalind /)
    expect(first).toBeLessThan(nathaniel)
    expect(second).toBeGreaterThan(nathaniel)
    const firstChildren = [await left(/^Silas /), await left(/^Agnes /)]
    const secondChildren = [await left(/^Jasper /), await left(/^Edmund /)]
    expect(Math.max(...firstChildren)).toBeLessThan(Math.min(...secondChildren))
    await expectAccessible(page)
  })

  await test.step('the buttons zoom in and out, and center the tree again', async () => {
    const viewport = tree.locator('[data-viewport]')
    const scale = async () =>
      Number(/scale\(([\d.]+)\)/.exec((await viewport.getAttribute('transform')) ?? '')?.[1])
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(scale).toBeGreaterThan(1)
    await page.getByRole('button', { name: 'Center the tree' }).click()
    await expect.poll(scale).toBe(1)
  })

  await test.step('Enter on a box opens that person page', async () => {
    await center.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(heading(page, /Quillfeather/)).toBeVisible()
    await expect(page).toHaveURL(/\/people\//)
  })

  await test.step('Back returns to the tree, centered where it was', async () => {
    await page.goBack()
    await expect(center).toHaveAccessibleName(/^Nathaniel Quillfeather/)
  })

  await test.step('tapping the person in the center opens their page', async () => {
    await (isMobile ? center.tap() : center.click())
    await expect(heading(page, 'Nathaniel Quillfeather')).toBeVisible()
    await page.goBack()
    await expect(center).toHaveAccessibleName(/^Nathaniel Quillfeather/)
  })

  await test.step('the link under the tree opens their page too', async () => {
    await page.getByRole('link', { name: "Open Nathaniel Quillfeather's page" }).click()
    await expect(heading(page, 'Nathaniel Quillfeather')).toBeVisible()
    await expectAccessible(page)
  })
})

test('a member switches between Whole family and the Hourglass (#156)', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
  const whole = page.getByRole('link', { name: 'Whole family' })
  const hourglass = page.getByRole('link', { name: 'Hourglass' })
  // Abel's sister, and his mother's brother's son.
  const sister = tree.getByRole('button', { name: /^Patience Quillfeather/ })
  const cousin = tree.getByRole('button', { name: /^Oswin Marrowdale/ })

  await test.step('the tree opens on Whole family, with sisters and cousins', async () => {
    await expect(whole).toHaveAttribute('aria-current', 'page')
    await expect(hourglass).not.toHaveAttribute('aria-current')
    await expect(sister).toHaveCount(1)
    await expect(cousin.first()).toBeAttached()
    await expectAccessible(page)
  })

  await test.step('the switch and Options sit on one line, on a phone too', async () => {
    const switchBox = await whole.boundingBox()
    const optionsBox = await page.getByRole('button', { name: 'Options' }).boundingBox()
    if (!switchBox || !optionsBox) throw new Error('The controls are not shown')
    expect(
      Math.abs(switchBox.y + switchBox.height / 2 - (optionsBox.y + optionsBox.height / 2)),
    ).toBeLessThan(4)
  })

  await test.step('the Hourglass shows the direct line, keeping Abel in the center', async () => {
    await hourglass.click()
    await expect(page).toHaveURL(/[?&]view=hourglass(&|$)/)
    await expect(hourglass).toHaveAttribute('aria-current', 'page')
    await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
    await expect(sister).toHaveCount(0)
    await expect(
      tree.getByRole('button', { name: /^Nathaniel Quillfeather/ }).first(),
    ).toBeAttached()
    await expectAccessible(page)
  })

  await test.step('reloading keeps the view, and Back returns to Whole family', async () => {
    await page.reload()
    await expect(hourglass).toHaveAttribute('aria-current', 'page')
    await page.goBack()
    await expect(whole).toHaveAttribute('aria-current', 'page')
    await expect(sister).toHaveCount(1)
  })
})

test('a member explores Whole family by keyboard, screen reader and touch (#158)', async ({
  page,
}) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  const center = tree.locator('[aria-current="true"]')
  await expect(center).toHaveAccessibleName(/^Abel Quillfeather/)
  const outline = page.getByRole('region', { name: 'People shown' })
  const siblingsWith = (name: RegExp) =>
    outline
      .getByRole('list', { name: 'Brothers and sisters' })
      .filter({ has: page.getByRole('link', { name }) })

  await test.step('the list for screen readers names brothers, sisters, aunts and uncles', async () => {
    // Abel's sister, and his father's sister.
    await expect(siblingsWith(/^Patience Quillfeather/)).toHaveCount(1)
    await expect(siblingsWith(/^Agnes Quillfeather/)).toHaveCount(1)
    await expectAccessible(page)
  })

  await test.step('the arrow keys move up a row and along it, and Space centers there', async () => {
    await center.focus()
    await page.keyboard.press('ArrowUp')
    await expect(page.locator(':focus')).toHaveAccessibleName(/^Silas Quillfeather/)
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator(':focus')).toHaveAccessibleName(/^Agnes Quillfeather/)
    await page.keyboard.press('Space')
    await expect(center).toHaveAccessibleName(/^Agnes Quillfeather/)
    await expect(page).toHaveURL(new RegExp(`person=${ids.get('Agnes Quillfeather') ?? 'missing'}`))
  })

  await test.step('tapping a cousin centers the tree on him', async () => {
    await page.goBack()
    await expect(center).toHaveAccessibleName(/^Abel Quillfeather/)
    const cousin = tree.getByRole('button', { name: /^Oswin Marrowdale/ }).first()
    await dragIntoView(page, tree, cousin)
    await cousin.click()
    await expect(center).toHaveAccessibleName(/^Oswin Marrowdale/)
    await expectAccessible(page)
  })

  await test.step('a tag marks children left out, such as a grandmother’s by a later marriage', async () => {
    await page.goto(`/trees/${TREE.treeId}?person=${ids.get('Aurelie Marrowdale') ?? 'missing'}`)
    await expect(center).toHaveAccessibleName(/^Aurelie Marrowdale/)
    await expect(page.locator('[data-hidden-children] text')).toHaveText('3 more')
    await expect(outline.getByText('3 children not shown here')).toBeAttached()
    await expectAccessible(page)
  })
})

test('a member shows fewer and more generations from Options (#160)', async ({ page }) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
  const options = page.getByRole('button', { name: 'Options' })
  const panel = page.getByRole('group', { name: 'Tree options' })
  const above = panel.getByRole('status').first()
  const grandparent = tree.getByRole('button', { name: /^Nathaniel Quillfeather/ })

  await test.step('Options opens a panel below it', async () => {
    await expect(options).toHaveAttribute('aria-expanded', 'false')
    await expect(panel).toBeHidden()
    await options.click()
    await expect(options).toHaveAttribute('aria-expanded', 'true')
    await expect(above).toHaveText('2 generations above')
    await expectAccessible(page)
  })

  await test.step('fewer generations above leaves out the grandparents', async () => {
    await expect(grandparent).toHaveCount(1)
    const fewer = panel.getByRole('button', { name: 'Fewer generations above' })
    await fewer.click()
    await expect(above).toHaveText('1 generation above')
    await expect(fewer).toBeDisabled()
    await expect(page).toHaveURL(/[?&]up=1(&|$)/)
    await expect(grandparent).toHaveCount(0)
    await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
  })

  await test.step('more brings them back, and the usual number leaves the address', async () => {
    const more = panel.getByRole('button', { name: 'More generations above' })
    await more.click()
    await expect(above).toHaveText('2 generations above')
    await expect(page).not.toHaveURL(/[?&]up=/)
    await expect(grandparent).toHaveCount(1)
  })

  await test.step('Escape closes the panel and goes back to Options', async () => {
    await panel.getByRole('button', { name: 'More generations below' }).focus()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(options).toBeFocused()
    await expect(options).toHaveAttribute('aria-expanded', 'false')
    await expectAccessible(page)
  })
})

test('a member prints the tree and saves it as an image (#93)', async ({ page }, testInfo) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
  const printed = page.locator('[data-print-tree] svg')
  const panel = page.getByRole('group', { name: 'Tree options' })

  await test.step('the picture to print is hidden on screen', async () => {
    await expect(printed).toBeHidden()
    await page.getByRole('button', { name: 'Options' }).click()
    await expect(panel.getByRole('button', { name: 'Print' })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the print layout shows only the tree, scaled to fit the page', async () => {
    await page.emulateMedia({ media: 'print' })
    await expect(page.getByRole('banner')).toBeHidden()
    await expect(heading(page, 'Family tree')).toBeHidden()
    await expect(tree).toBeHidden()
    for (const control of [
      'Options',
      'More generations above',
      'Print',
      'Save as image',
      'Zoom in',
    ]) {
      await expect(page.getByRole('button', { name: control })).toBeHidden()
    }
    await expect(printed).toBeVisible()
    await expect(printed.getByText('Abel Quillfeather', { exact: true })).toBeVisible()
    // Whole family prints his sister too (#158).
    await expect(printed.getByText('Patience Quillfeather', { exact: true })).toBeVisible()
    const size = await printed.boundingBox()
    const viewport = page.viewportSize()
    if (!size || !viewport) throw new Error('The picture is not drawn')
    expect(size.width).toBeLessThanOrEqual(viewport.width)
    expect(size.height).toBeLessThanOrEqual(viewport.height)
    await page.emulateMedia({ media: 'screen' })
    await expect(tree).toBeVisible()
  })

  await test.step('"Save as image" downloads an SVG that opens on its own', async () => {
    const downloading = page.waitForEvent('download')
    await panel.getByRole('button', { name: 'Save as image' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toBe('family-tree.svg')
    const file = testInfo.outputPath('family-tree.svg')
    await download.saveAs(file)
    expect(await readFile(file, 'utf8')).toMatch(/^<\?xml[^>]*\?>\s*<svg /)

    const image = await page.context().newPage()
    await image.goto(pathToFileURL(file).href)
    await expect(image.locator('svg > title')).toHaveText(
      'Family tree centered on Abel Quillfeather (Whole family)',
    )
    await expect(image.getByText('Abel Quillfeather', { exact: true })).toBeVisible()
    await expect(image.getByText('Temperance Marrowdale', { exact: true })).toBeVisible()
    await image.close()
  })
})

test('the tree uses the whole window, with everything else still on screen (#161)', async ({
  page,
  isMobile,
}) => {
  // A widescreen monitor, full screen. The phone keeps its own size.
  if (!isMobile) await page.setViewportSize({ width: 1920, height: 1080 })
  await signInAs(page, 'viewer')
  // In Whole family a box with a date phrase in brackets, wrapped over two lines, falls across
  // the frame's edge at this size, and axe compares the half it can see with the box's name as
  // if the closing bracket were missing. The Hourglass keeps this check about the frame.
  await page.goto(`/trees/${TREE.treeId}?view=hourglass`)
  const tree = page.getByRole('group', { name: /^Family tree centered on/ })
  await expect(tree).toHaveAccessibleName('Family tree centered on Abel Quillfeather')
  const window = page.viewportSize()
  if (!window) throw new Error('No viewport')

  await test.step('it reaches across the window', async () => {
    const frame = await tree.boundingBox()
    if (!frame) throw new Error('The tree is not drawn')
    expect(frame.width).toBeGreaterThan(window.width - 64)
    await expectAccessible(page)
  })

  if (isMobile) {
    await test.step('on a phone it keeps a useful height, and the page scrolls on', async () => {
      const frame = await tree.boundingBox()
      if (!frame) throw new Error('The tree is not drawn')
      expect(frame.height).toBeGreaterThanOrEqual(320)
    })
  } else {
    await test.step('it fills the height left, with the link and footer still on screen', async () => {
      const frame = await tree.boundingBox()
      if (!frame) throw new Error('The tree is not drawn')
      expect(frame.height).toBeGreaterThan(window.height / 2)
      await expect(
        page.getByRole('link', { name: "Open Abel Quillfeather's page" }),
      ).toBeInViewport()
      await expect(
        page.getByRole('contentinfo').getByRole('link', { name: 'Help' }),
      ).toBeInViewport()
      const scrolls = await page.evaluate(
        () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
      )
      expect(scrolls).toBe(false)
    })
  }

  await test.step('it opens with the person in the middle', async () => {
    const frame = await tree.boundingBox()
    const center = await tree.locator('[aria-current="true"]').boundingBox()
    if (!frame || !center) throw new Error('The tree is not drawn')
    const middle = (box: { x: number; width: number }) => box.x + box.width / 2
    expect(Math.abs(middle(center) - middle(frame))).toBeLessThan(center.width / 2)
  })

  await test.step('the header reaches across the window too', async () => {
    const menu = await page.getByRole('button', { name: 'Your account' }).boundingBox()
    if (!menu) throw new Error('No menu')
    expect(menu.x + menu.width).toBeGreaterThan(window.width - 64)
  })

  await test.step("a person's page keeps a reading column, under a full-width header", async () => {
    await page.getByRole('link', { name: "Open Abel Quillfeather's page" }).click()
    await expect(heading(page, 'Abel Quillfeather')).toBeVisible()
    const main = await page.getByRole('main').boundingBox()
    if (!main) throw new Error('No main content')
    expect(main.width).toBeLessThanOrEqual(1024)
    const menu = await page.getByRole('button', { name: 'Your account' }).boundingBox()
    if (!menu) throw new Error('No menu')
    expect(menu.x + menu.width).toBeGreaterThan(window.width - 64)
    await expectAccessible(page)
  })
})
