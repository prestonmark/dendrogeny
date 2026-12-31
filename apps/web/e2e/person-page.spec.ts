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

  await test.step('"This is me" under More links the member to them, and stays after a reload', async () => {
    await (await openMore(page)).getByRole('button', { name: 'This is me' }).click()
    await expect(page.getByText('This is you.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
    await page.reload()
    await expect(heading(page, 'Abel Quillfeather')).toBeVisible()
    await expect(page.getByText('This is you.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
    await expect(
      (await openMore(page)).getByRole('button', { name: "This isn't me" }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('it fits a 360 pixel wide screen', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
  })
})

test("an owner's actions fit two lines on a phone, with the rest under More (#176)", async ({
  page,
}) => {
  await signInAs(page, 'owner')
  await page.goto(`/trees/${TREE.treeId}/people/${ids.get('Silas Quillfeather') ?? ''}`)
  await expect(heading(page, 'Silas Quillfeather')).toBeVisible()
  const more = page.getByRole('button', { name: 'More', exact: true })
  const row = page.locator('[data-actions-row]')

  for (const width of [1280, 360]) {
    await test.step(`at ${String(width)} pixels the row holds four actions on at most two lines`, async () => {
      await page.setViewportSize({ width, height: 780 })
      const tops = await row.evaluate((element) =>
        Array.from(element.children, (child) => Math.round(child.getBoundingClientRect().top)),
      )
      expect(tops).toHaveLength(4)
      expect(new Set(tops).size).toBeLessThanOrEqual(2)
    })

    await test.step(`at ${String(width)} pixels More opens a list that stays on the screen`, async () => {
      const list = await openMore(page)
      await expect(list.getByRole('listitem')).toHaveText([
        'This is me',
        'Make home person',
        'Family links',
        'Merge with…',
        'History',
        'Delete',
      ])
      const box = await list.boundingBox()
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
      await expectAccessible(page)
    })

    await test.step(`at ${String(width)} pixels Escape closes it and returns to More`, async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('list', { name: 'More actions' })).toBeHidden()
      await expect(more).toBeFocused()
    })
  }

  await test.step('a click outside closes it', async () => {
    await openMore(page)
    await heading(page, 'Silas Quillfeather').click()
    await expect(page.getByRole('list', { name: 'More actions' })).toBeHidden()
  })

  await test.step('Make home person from More says so under the name', async () => {
    await (await openMore(page)).getByRole('button', { name: 'Make home person' }).click()
    await expect(page.getByText("This is the tree's home person.")).toBeVisible()
    await expect((await openMore(page)).getByRole('listitem')).toHaveText([
      'This is me',
      'Family links',
      'Merge with…',
      'History',
      'Delete',
    ])
  })
})

test('the timeline puts each date beside its event, or above it on a phone (#177)', async ({
  page,
}) => {
  await signInAs(page, 'viewer')
  await page.goto(`/trees/${TREE.treeId}/people/${ids.get('Silas Quillfeather') ?? ''}`)
  const events = page.getByRole('region', { name: 'Life events' }).getByRole('listitem')
  const birth = events.first()
  await expect(birth.getByRole('heading', { level: 3 })).toHaveText('Birth')
  await expect(birth.locator('[data-event-date]')).toHaveText('March 1752')

  await test.step('on a desktop the dates make a column on the left', async () => {
    await page.setViewportSize({ width: 1280, height: 780 })
    const date = await birth.locator('[data-event-date]').boundingBox()
    const title = await birth.getByRole('heading', { level: 3 }).boundingBox()
    expect((date?.x ?? 0) + (date?.width ?? 0)).toBeLessThanOrEqual(title?.x ?? 0)
    expect(Math.abs((date?.y ?? 0) - (title?.y ?? 0))).toBeLessThanOrEqual(4)
    const lefts = await events.evaluateAll((items) =>
      items.map((item) =>
        Math.round(item.querySelector('[data-event-date]')?.getBoundingClientRect().left ?? -1),
      ),
    )
    expect(new Set(lefts).size).toBe(1)
    await expectAccessible(page)
  })

  await test.step('on a phone each date sits above its event', async () => {
    await page.setViewportSize({ width: 360, height: 780 })
    const date = await birth.locator('[data-event-date]').boundingBox()
    const title = await birth.getByRole('heading', { level: 3 }).boundingBox()
    expect((date?.y ?? 0) + (date?.height ?? 0)).toBeLessThanOrEqual(title?.y ?? 0)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(360)
    await expectAccessible(page)
  })
})
