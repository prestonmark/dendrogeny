import type { Me, TreeGraph, TreeSummary } from '@dendrogeny/domain'
import { createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App.tsx'
import type { AuthClient } from '../auth/auth-client.ts'
import { createQueryClient } from '../query-client.ts'
import { fakeApi, inTurn } from '../testing/fake-api.ts'

// The tree view (ADR 0010, #85), in the whole app so addresses and Back are real.

const TREE = 'tree-a'
const IVY = '33333333-3333-4333-8333-333333333331'
const ROWAN = '33333333-3333-4333-8333-333333333332'
const WREN = '33333333-3333-4333-8333-333333333333'
const ASH = '33333333-3333-4333-8333-333333333334'
const MOSS = '33333333-3333-4333-8333-333333333335'
const UNNAMED = '33333333-3333-4333-8333-333333333336'

/** A made-up family: Ivy and Rowan, their daughter Wren, her partner Ash and their son Moss. */
const GRAPH: TreeGraph = {
  treeVersion: 3,
  people: [
    {
      id: IVY,
      sex: 'female',
      name: 'Ivy Larkspur',
      birth: { type: 'birth', date: 'about 1850', year: 1850 },
      death: { type: 'death', date: '1921', year: 1921 },
    },
    {
      id: ROWAN,
      sex: 'male',
      name: 'Rowan Larkspur',
      birth: { type: 'birth', date: '1848', year: 1848 },
    },
    { id: WREN, sex: 'female', name: 'Wren Larkspur' },
    { id: ASH, sex: 'male', name: 'Ash Thistlewood' },
    { id: MOSS, sex: 'male', name: 'Moss Thistlewood' },
    { id: UNNAMED, sex: 'unknown', name: '' },
  ],
  families: [
    {
      id: '44444444-4444-4444-8444-444444444441',
      partners: [IVY, ROWAN],
      children: [{ personId: WREN }],
    },
    {
      id: '44444444-4444-4444-8444-444444444442',
      partners: [WREN, ASH],
      children: [{ personId: MOSS, relationships: { [ASH]: 'adopted' } }, { personId: UNNAMED }],
    },
  ],
}

function treeWith(links: Partial<Pick<TreeSummary, 'personId' | 'homePersonId'>> = {}): Me {
  return {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Ash Family', role: 'viewer', ...links }],
  }
}

function renderTree(path: string, me: Me = treeWith()) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const auth: AuthClient = {
    getUser: () => Promise.resolve({ email: undefined, accessToken: 'access-token-1' }),
    signIn: () => Promise.resolve(),
    completeSignIn: () => Promise.reject(new Error('unused')),
    signOut: () => Promise.resolve(),
    addPasskeyUrl: () => 'https://auth.example.com/passkeys/add',
  }
  const api = fakeApi({ fetchMe: inTurn(me), fetchGraph: inTurn(GRAPH) })
  render(
    <App
      siteName="Example Family Tree"
      contactEmail="privacy@example.com"
      auth={auth}
      api={api}
      history={history}
      queryClient={createQueryClient({ retry: false })}
    />,
  )
  return { history }
}

/** The drawing of the tree, once it has loaded. */
const drawing = () => screen.findByRole('group', { name: /^Family tree centered on/ })

/** The box the tree is centered on. */
async function center() {
  const tree = await drawing()
  const current = tree.querySelector('[aria-current="true"]')
  if (!current) throw new Error('No box is the center')
  return current
}

const box = async (name: string | RegExp) => within(await drawing()).getByRole('button', { name })
const searchOf = (history: ReturnType<typeof createMemoryHistory>) =>
  new URLSearchParams(history.location.search)

/** Opens the Options panel above the tree (#160), and gives it back. */
async function openOptions() {
  fireEvent.click(await screen.findByRole('button', { name: 'Options' }))
  return screen.getByRole('group', { name: 'Tree options' })
}

/** The scale in the drawing's transform, such as 1 for translate(200,300) scale(1). */
async function scale() {
  const viewport = (await drawing()).querySelector('[data-viewport]')
  const match = /scale\(([\d.]+)\)/.exec(viewport?.getAttribute('transform') ?? '')
  return Number(match?.[1])
}

beforeEach(() => {
  // Reduced motion, so zooming and recentering happen at once in these tests.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the tree view', () => {
  describe('opens on', () => {
    it('the person in the address', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`, treeWith({ personId: MOSS, homePersonId: IVY }))
      expect((await center()).getAttribute('aria-label')).toBe('Wren Larkspur')
      expect((await drawing()).getAttribute('aria-label')).toBe(
        'Family tree centered on Wren Larkspur',
      )
    })

    it('you, when the address names no one', async () => {
      renderTree(`/trees/${TREE}`, treeWith({ personId: MOSS, homePersonId: IVY }))
      expect((await center()).getAttribute('aria-label')).toBe('Moss Thistlewood')
    })

    it('the home person, when you have said who you are in no tree', async () => {
      renderTree(`/trees/${TREE}`, treeWith({ homePersonId: IVY }))
      expect((await center()).getAttribute('aria-label')).toBe('Ivy Larkspur, about 1850 – 1921')
    })

    it('the first person, when there is no home person either', async () => {
      renderTree(`/trees/${TREE}`)
      expect((await center()).getAttribute('aria-label')).toBe('Ivy Larkspur, about 1850 – 1921')
    })

    it('you, when the address names someone no longer in the tree', async () => {
      renderTree(
        `/trees/${TREE}?person=99999999-9999-4999-8999-999999999999`,
        treeWith({ personId: MOSS }),
      )
      expect((await center()).getAttribute('aria-label')).toBe('Moss Thistlewood')
    })
  })

  it('names each box by the name and life years it shows', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    expect(await box('Ivy Larkspur, about 1850 – 1921')).toBeDefined()
    expect(await box('Rowan Larkspur, born 1848')).toBeDefined()
    expect(await box('Ash Thistlewood')).toBeDefined()
    expect(await box('No name recorded')).toBeDefined()
  })

  describe('tapping someone', () => {
    it('recenters the tree on them and puts them in the address', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      fireEvent.click(await box('Ivy Larkspur, about 1850 – 1921'))
      await waitFor(async () => {
        expect((await center()).getAttribute('aria-label')).toBe('Ivy Larkspur, about 1850 – 1921')
      })
      expect(searchOf(history).get('person')).toBe(IVY)
    })

    it('can be undone with Back', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      fireEvent.click(await box('Moss Thistlewood'))
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(MOSS)
      })
      act(() => {
        history.back()
      })
      await waitFor(async () => {
        expect((await center()).getAttribute('aria-label')).toBe('Wren Larkspur')
      })
    })

    it('opens the page of the person in the center', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      fireEvent.click(await center())
      expect(await screen.findByRole('heading', { level: 1, name: 'Wren Larkspur' })).toBeDefined()
      expect(history.location.pathname).toBe(`/trees/${TREE}/people/${WREN}`)
    })

    it('centers someone else first, then opens their page when tapped again', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      fireEvent.click(await box('Moss Thistlewood'))
      await waitFor(async () => {
        expect((await center()).getAttribute('aria-label')).toBe('Moss Thistlewood')
      })
      expect(screen.queryByRole('heading', { level: 1, name: 'Moss Thistlewood' })).toBeNull()
      fireEvent.click(await box('Moss Thistlewood'))
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Moss Thistlewood' }),
      ).toBeDefined()
      expect(history.location.pathname).toBe(`/trees/${TREE}/people/${MOSS}`)
    })

    it('keeps the generations shown', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}&up=4&down=1`)
      fireEvent.click(await box('Moss Thistlewood'))
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(MOSS)
      })
      expect(searchOf(history).get('up')).toBe('4')
      expect(searchOf(history).get('down')).toBe('1')
    })
  })

  describe('with a keyboard', () => {
    it('has one tab stop in the tree: the person it is centered on', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      const stops = within(await drawing())
        .getAllByRole('button')
        .filter((each) => each.getAttribute('tabindex') === '0')
      expect(stops.map((each) => each.getAttribute('aria-label'))).toEqual(['Wren Larkspur'])
    })

    it('moves between relatives with the arrow keys', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      const wren = await box('Wren Larkspur')
      wren.focus()
      fireEvent.keyDown(wren, { key: 'ArrowUp' })
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Ivy Larkspur, about 1850 – 1921',
      )
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Rowan Larkspur, born 1848')
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Wren Larkspur')
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Ash Thistlewood')
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Moss Thistlewood')
      // The box with focus is now the tab stop.
      expect(document.activeElement?.getAttribute('tabindex')).toBe('0')
    })

    it('opens the person page with Enter', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      const moss = await box('Moss Thistlewood')
      moss.focus()
      fireEvent.keyDown(moss, { key: 'Enter' })
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Moss Thistlewood' }),
      ).toBeDefined()
    })

    it('recenters on the box with focus with Space', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      const ash = await box('Ash Thistlewood')
      ash.focus()
      fireEvent.keyDown(ash, { key: ' ' })
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(ASH)
      })
    })

    it('says how to use it', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      await drawing()
      expect(screen.getByText(/arrow keys/i)).toBeDefined()
    })
  })

  describe('the link under the tree', () => {
    it('opens the page of the person in the center', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      await drawing()
      const link = screen.getByRole('link', { name: "Open Wren Larkspur's page" })
      expect(link.getAttribute('href')).toBe(`/trees/${TREE}/people/${WREN}`)
      fireEvent.click(link)
      expect(await screen.findByRole('heading', { level: 1, name: 'Wren Larkspur' })).toBeDefined()
    })

    it('follows the tree as it recenters', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      fireEvent.click(await box('Ivy Larkspur, about 1850 – 1921'))
      const link = await screen.findByRole('link', { name: "Open Ivy Larkspur's page" })
      expect(link.getAttribute('href')).toBe(`/trees/${TREE}/people/${IVY}`)
    })

    it('reads sensibly for someone with no name recorded', async () => {
      renderTree(`/trees/${TREE}?person=${UNNAMED}`)
      await drawing()
      expect(
        screen.getByRole('link', { name: "Open this person's page" }).getAttribute('href'),
      ).toBe(`/trees/${TREE}/people/${UNNAMED}`)
    })
  })

  it('says how to open a page by tapping', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    await drawing()
    expect(screen.getByText(/tap them again to open their page/i)).toBeDefined()
  })

  it('lists the people shown for screen readers, nested by family, each centering the tree', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    const outline = await screen.findByRole('region', { name: 'People shown' })
    const wren = within(outline).getByRole('link', { name: 'Wren Larkspur' })
    expect(wren.getAttribute('href')).toBe(`/trees/${TREE}?person=${WREN}`)
    const top = wren.closest('li') as HTMLElement
    const parents = within(top).getByRole('list', { name: 'Parents' })
    expect(
      within(parents)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Ivy Larkspur, about 1850 – 1921', 'Rowan Larkspur, born 1848'])
    const partners = within(top).getByRole('list', { name: 'Partners and children' })
    expect(within(partners).getByRole('link', { name: 'Ash Thistlewood' })).toBeDefined()
    expect(within(partners).getByText(/adopted/)).toBeDefined()
    expect(within(partners).getByRole('link', { name: 'Moss Thistlewood' })).toBeDefined()
  })

  it('draws adopted, step and foster links differently, and labels them', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    const tree = await drawing()
    const links = [...tree.querySelectorAll('[data-relationship]')]
    const adopted = links.filter((link) => link.getAttribute('data-relationship') === 'adopted')
    const birth = links.filter((link) => link.getAttribute('data-relationship') === 'birth')
    expect(adopted).toHaveLength(1)
    expect(adopted[0]?.getAttribute('stroke-dasharray')).toBeTruthy()
    expect(birth.length).toBeGreaterThan(0)
    expect(birth.every((link) => !link.hasAttribute('stroke-dasharray'))).toBe(true)
    // Moss is Wren's by birth and adopted by Ash, so the label says by whom (#154).
    expect(within(tree).getByText('adopted by Ash Thistlewood')).toBeDefined()
  })

  it("shows placeholders for parents who aren't recorded, which aren't buttons", async () => {
    renderTree(`/trees/${TREE}?person=${IVY}`)
    const tree = await drawing()
    expect(tree.querySelectorAll('[data-missing-parent]')).toHaveLength(2)
    expect(within(tree).queryAllByRole('button', { name: /not recorded/i })).toEqual([])
  })

  describe('options (#160)', () => {
    it('keeps only an Options button above the tree, its panel closed until opened', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      await drawing()
      const options = screen.getByRole('button', { name: 'Options' })
      expect(options.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('group', { name: 'Tree options' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Print' })).toBeNull()

      const panel = await openOptions()
      expect(options.getAttribute('aria-expanded')).toBe('true')
      expect(options.getAttribute('aria-controls')).toBe(panel.id)
      expect(within(panel).getByRole('button', { name: 'Print' })).toBeDefined()
      expect(within(panel).getByRole('button', { name: 'Save as image' })).toBeDefined()
    })

    it('stays open while used, and closes with the Options button', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}`)
      const panel = await openOptions()
      fireEvent.click(within(panel).getByRole('button', { name: 'More generations above' }))
      await waitFor(() => {
        expect(searchOf(history).get('up')).toBe('3')
      })
      expect(screen.getByRole('group', { name: 'Tree options' })).toBe(panel)

      fireEvent.click(screen.getByRole('button', { name: 'Options' }))
      expect(screen.getByRole('button', { name: 'Options' }).getAttribute('aria-expanded')).toBe(
        'false',
      )
      expect(screen.queryByRole('group', { name: 'Tree options' })).toBeNull()
    })

    it('closes with Escape, and focus goes back to the Options button', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      const panel = await openOptions()
      const more = within(panel).getByRole('button', { name: 'More generations below' })
      more.focus()
      fireEvent.keyDown(more, { key: 'Escape' })
      const options = screen.getByRole('button', { name: 'Options' })
      expect(options.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('group', { name: 'Tree options' })).toBeNull()
      expect(document.activeElement).toBe(options)
    })
  })

  describe('generations (#160)', () => {
    it('shows more above, keeping the person', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&view=hourglass`)
      const panel = await openOptions()
      fireEvent.click(within(panel).getByRole('button', { name: 'More generations above' }))
      await waitFor(() => {
        expect(searchOf(history).get('up')).toBe('4')
      })
      expect(searchOf(history).get('person')).toBe(MOSS)
    })

    it('shows fewer above', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&up=2`)
      expect(await box('Ivy Larkspur, about 1850 – 1921')).toBeDefined()
      const panel = await openOptions()
      fireEvent.click(within(panel).getByRole('button', { name: 'Fewer generations above' }))
      await waitFor(() => {
        expect(searchOf(history).get('up')).toBe('1')
      })
      expect(within(await drawing()).queryByRole('button', { name: /^Ivy Larkspur/ })).toBeNull()
      expect(await box('Wren Larkspur')).toBeDefined()
    })

    it('shows more and fewer below, leaving the default out of the address', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${IVY}&down=1`)
      expect(within(await drawing()).queryByRole('button', { name: 'Moss Thistlewood' })).toBeNull()
      const panel = await openOptions()

      fireEvent.click(within(panel).getByRole('button', { name: 'More generations below' }))
      await waitFor(() => {
        expect(searchOf(history).has('down')).toBe(false)
      })
      expect(await box('Moss Thistlewood')).toBeDefined()

      fireEvent.click(within(panel).getByRole('button', { name: 'Fewer generations below' }))
      await waitFor(() => {
        expect(searchOf(history).get('down')).toBe('1')
      })
      expect(within(await drawing()).queryByRole('button', { name: 'Moss Thistlewood' })).toBeNull()
      expect(searchOf(history).get('person')).toBe(IVY)
    })

    it('shows each number, and announces it when it changes', async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}&up=2&down=1`)
      const panel = await openOptions()
      const numbers = () =>
        within(panel)
          .getAllByRole('status')
          .map((status) => status.textContent)
      expect(numbers()).toEqual(['2 generations above', '1 generation below'])

      fireEvent.click(within(panel).getByRole('button', { name: 'Fewer generations above' }))
      fireEvent.click(within(panel).getByRole('button', { name: 'Fewer generations below' }))
      await waitFor(() => {
        expect(numbers()).toEqual(['1 generation above', '0 generations below'])
      })
      for (const status of within(panel).getAllByRole('status')) {
        expect(status.getAttribute('aria-live')).toBe('polite')
      }
    })

    it('turns the buttons off at 1 to 10 above and 0 to 10 below in the Hourglass, keeping them in reach', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&up=10&down=10&view=hourglass`)
      let panel = await openOptions()
      const offAt = (name: string) =>
        within(panel).getByRole('button', { name }).getAttribute('aria-disabled')
      expect(offAt('More generations above')).toBe('true')
      expect(offAt('More generations below')).toBe('true')
      expect(offAt('Fewer generations above')).toBe('false')
      expect(offAt('Fewer generations below')).toBe('false')

      // Turned off, not disabled, so focus stays on a button that reaches the limit.
      const more = within(panel).getByRole('button', { name: 'More generations above' })
      expect(more.hasAttribute('disabled')).toBe(false)
      fireEvent.click(more)
      expect(searchOf(history).get('up')).toBe('10')

      cleanup()
      renderTree(`/trees/${TREE}?person=${MOSS}&up=1&down=0&view=hourglass`)
      panel = await openOptions()
      expect(offAt('Fewer generations above')).toBe('true')
      expect(offAt('Fewer generations below')).toBe('true')
      expect(offAt('More generations above')).toBe('false')
      expect(offAt('More generations below')).toBe('false')
    })

    it('replaces the address, so Back goes to the person before, not the step before', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${WREN}&view=hourglass`)
      fireEvent.click(await box('Moss Thistlewood'))
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(MOSS)
      })
      const panel = await openOptions()
      fireEvent.click(within(panel).getByRole('button', { name: 'More generations above' }))
      await waitFor(() => {
        expect(searchOf(history).get('up')).toBe('4')
      })
      act(() => {
        history.back()
      })
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(WREN)
      })
      expect(searchOf(history).has('up')).toBe(false)
    })
  })

  describe('views (#156)', () => {
    const view = (name: string) => screen.getByRole('link', { name })
    const current = () =>
      ['Whole family', 'Hourglass'].filter((name) => view(name).getAttribute('aria-current'))

    it('opens on Whole family, which shows brothers and sisters', async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}`)
      expect(await box('No name recorded')).toBeDefined()
      expect(current()).toEqual(['Whole family'])
      expect(view('Whole family').getAttribute('aria-current')).toBe('page')
    })

    it('shows the Hourglass when the address asks for it, without brothers and sisters', async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}&view=hourglass`)
      await drawing()
      expect(current()).toEqual(['Hourglass'])
      expect(within(await drawing()).queryByRole('button', { name: 'No name recorded' })).toBeNull()
    })

    it('falls back to Whole family for a view it does not know', async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}&view=fan`)
      await drawing()
      expect(current()).toEqual(['Whole family'])
    })

    it('switches, keeping the person in the center and leaving out the generations', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&up=4&down=1`)
      await drawing()
      fireEvent.click(view('Hourglass'))
      await waitFor(() => {
        expect(searchOf(history).get('view')).toBe('hourglass')
      })
      expect(searchOf(history).get('person')).toBe(MOSS)
      expect(searchOf(history).has('up')).toBe(false)
      expect(searchOf(history).has('down')).toBe(false)
      expect((await center()).getAttribute('aria-label')).toBe('Moss Thistlewood')

      fireEvent.click(view('Whole family'))
      await waitFor(() => {
        expect(searchOf(history).has('view')).toBe(false)
      })
      expect(searchOf(history).get('person')).toBe(MOSS)
    })

    it('can be undone with Back', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}`)
      await drawing()
      fireEvent.click(view('Hourglass'))
      await waitFor(() => {
        expect(current()).toEqual(['Hourglass'])
      })
      act(() => {
        history.back()
      })
      await waitFor(() => {
        expect(current()).toEqual(['Whole family'])
      })
    })

    it('stays the same when the tree centers on someone else', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&view=hourglass`)
      fireEvent.click(await box('Wren Larkspur'))
      await waitFor(() => {
        expect(searchOf(history).get('person')).toBe(WREN)
      })
      expect(searchOf(history).get('view')).toBe('hourglass')
    })

    it("shows each view's own usual generations and limits", async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}`)
      let panel = await openOptions()
      const numbers = () =>
        within(panel)
          .getAllByRole('status')
          .map((each) => each.textContent)
      const offAt = (name: string) =>
        within(panel).getByRole('button', { name }).getAttribute('aria-disabled')
      expect(numbers()).toEqual(['2 generations above', '2 generations below'])

      cleanup()
      renderTree(`/trees/${TREE}?person=${MOSS}&up=4&down=4`)
      panel = await openOptions()
      expect(offAt('More generations above')).toBe('true')
      expect(offAt('More generations below')).toBe('true')

      cleanup()
      renderTree(`/trees/${TREE}?person=${MOSS}&up=4&down=4&view=hourglass`)
      panel = await openOptions()
      expect(offAt('More generations above')).toBe('false')
      expect(offAt('More generations below')).toBe('false')

      cleanup()
      renderTree(`/trees/${TREE}?person=${MOSS}&view=hourglass`)
      panel = await openOptions()
      expect(numbers()).toEqual(['3 generations above', '2 generations below'])
    })

    it('shows no more than Whole family allows when the address asks for more', async () => {
      renderTree(`/trees/${TREE}?person=${MOSS}&up=7`)
      const panel = await openOptions()
      expect(within(panel).getAllByRole('status')[0]?.textContent).toBe('4 generations above')
    })

    it('leaves out of the address the usual number for the view shown', async () => {
      const { history } = renderTree(`/trees/${TREE}?person=${MOSS}&up=3`)
      const panel = await openOptions()
      fireEvent.click(within(panel).getByRole('button', { name: 'Fewer generations above' }))
      await waitFor(() => {
        expect(searchOf(history).has('up')).toBe(false)
      })
    })
  })

  describe('zooming', () => {
    it('zooms in and out with the buttons', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      expect(await scale()).toBe(1)
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
      await waitFor(async () => {
        expect(await scale()).toBeGreaterThan(1)
      })
      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
      await waitFor(async () => {
        expect(await scale()).toBeLessThan(1)
      })
    })

    it('recenters at the usual size with the center button', async () => {
      renderTree(`/trees/${TREE}?person=${WREN}`)
      await drawing()
      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
      fireEvent.click(screen.getByRole('button', { name: 'Center the tree' }))
      await waitFor(async () => {
        expect(await scale()).toBe(1)
      })
    })
  })
})

describe('adding a parent from a placeholder (#91)', () => {
  const editor: Me = {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Ash Family', role: 'editor' }],
  }

  it('makes each placeholder a button for an editor, which opens the form for that parent', async () => {
    const { history } = renderTree(`/trees/${TREE}?person=${IVY}`, editor)
    const tree = await drawing()
    const placeholders = within(tree).getAllByRole('button', {
      name: 'Add a parent of Ivy Larkspur',
    })
    expect(placeholders).toHaveLength(2)
    // Still not a tab stop of their own: the tree keeps one.
    expect(placeholders.every((each) => each.getAttribute('tabindex') === '-1')).toBe(true)

    fireEvent.click(placeholders[0] as Element)
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${TREE}/people/new`)
    })
    // Ivy has no parents family, so the form starts one.
    expect(Object.fromEntries(searchOf(history))).toEqual({ of: IVY, as: 'parent' })
  })

  it('is reached with the arrow keys, and Enter opens the form', async () => {
    const { history } = renderTree(`/trees/${TREE}?person=${IVY}`, editor)
    const ivy = await box(/^Ivy Larkspur/)
    ivy.focus()
    fireEvent.keyDown(ivy, { key: 'ArrowUp' })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Add a parent of Ivy Larkspur')
    fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })
    await waitFor(() => {
      expect(history.location.pathname).toBe(`/trees/${TREE}/people/new`)
    })
  })

  it('leaves placeholders as pictures for a viewer, out of reach of the arrow keys', async () => {
    renderTree(`/trees/${TREE}?person=${IVY}`)
    const ivy = await box(/^Ivy Larkspur/)
    ivy.focus()
    fireEvent.keyDown(ivy, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(ivy)
    expect(within(await drawing()).queryAllByRole('button', { name: /^Add a parent/ })).toEqual([])
  })
})

describe('printing and saving as an image (#93)', () => {
  const editor: Me = {
    userId: 'user-1',
    trees: [{ treeId: TREE, name: 'Ash Family', role: 'editor' }],
  }
  const SVG = 'http://www.w3.org/2000/svg'
  let files: Blob[]
  let downloads: { href: string; name: string }[]

  beforeEach(() => {
    files = []
    downloads = []
    // jsdom has no object URLs, and following a download link would leave the page.
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn((file: Blob) => {
        files.push(file)
        return 'blob:tree-picture'
      }),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push({ href: this.href, name: this.download })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(URL, 'createObjectURL')
    Reflect.deleteProperty(URL, 'revokeObjectURL')
  })

  const readText = (file: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        resolve(typeof reader.result === 'string' ? reader.result : '')
      }
      reader.onerror = () => {
        reject(new Error('The file could not be read'))
      }
      reader.readAsText(file)
    })

  /** Saves the tree as shown, and gives back the file as a parsed document and as text. */
  async function save() {
    const panel = await openOptions()
    fireEvent.click(within(panel).getByRole('button', { name: 'Save as image' }))
    await waitFor(() => {
      expect(downloads).toHaveLength(1)
    })
    const file = files[0]
    if (!file) throw new Error('No file was made')
    const text = await readText(file)
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
    return { file, text, svg, download: downloads[0] }
  }

  it('downloads the tree as shown as an SVG file that stands on its own', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    const { file, text, svg, download } = await save()

    expect(download).toEqual({ href: 'blob:tree-picture', name: 'family-tree.svg' })
    expect(file.type).toBe('image/svg+xml')
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(svg.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(svg.namespaceURI).toBe(SVG)
    expect(svg.localName).toBe('svg')
    // A size of its own, so it opens at a readable size in a browser.
    expect(svg.getAttribute('viewBox')).toMatch(/^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/)
    expect(Number(svg.getAttribute('width'))).toBeGreaterThan(0)
    expect(Number(svg.getAttribute('height'))).toBeGreaterThan(0)
    expect(svg.querySelector('title')?.textContent).toBe(
      'Family tree centered on Wren Larkspur (Whole family)',
    )

    const words = svg.textContent
    for (const shown of [
      'Wren Larkspur',
      'Ivy Larkspur',
      'about 1850 – 1921',
      'Rowan Larkspur',
      'born 1848',
      'Ash Thistlewood',
      'Moss Thistlewood',
      'No name recorded',
      'adopted by Ash Thistlewood',
    ]) {
      expect(words).toContain(shown)
    }
  })

  it('holds the boxes and connectors shown, and none of the controls', async () => {
    renderTree(`/trees/${TREE}?person=${IVY}`, editor)
    const tree = await drawing()
    const boxes = tree.querySelectorAll('[data-box], [data-missing-parent]').length
    const lines = tree.querySelectorAll('[data-viewport] path').length
    const { svg } = await save()

    // One rectangle for each box, and one for the paper behind them.
    expect(svg.querySelectorAll('rect')).toHaveLength(boxes + 1)
    expect(svg.querySelectorAll('path')).toHaveLength(lines)
    // Placeholders are pictures in the file, not the editor's buttons.
    expect(svg.textContent).toContain('Not recorded')
    for (const control of ['Add a parent', 'Zoom', 'Center', 'More generations', 'Open']) {
      expect(svg.textContent).not.toContain(control)
    }
    expect(svg.querySelectorAll('[role="button"], [tabindex], [aria-current]')).toHaveLength(0)
  })

  it('is drawn black on white without the app’s style sheet', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    const { svg } = await save()

    expect(svg.querySelectorAll('[class], [style]')).toHaveLength(0)
    expect(svg.getAttribute('font-family')).toMatch(/sans-serif/)
    const paper = svg.querySelector('rect')
    expect(paper?.getAttribute('fill')).toBe('#ffffff')
    expect([paper?.getAttribute('width'), paper?.getAttribute('height')]).toEqual([
      svg.getAttribute('width'),
      svg.getAttribute('height'),
    ])
    const all = [svg, ...svg.querySelectorAll('*')]
    const strokes = new Set(all.flatMap((each) => each.getAttribute('stroke') ?? []))
    const fills = new Set(all.flatMap((each) => each.getAttribute('fill') ?? []))
    expect([...strokes]).toEqual(['#000000'])
    expect([...fills].filter((fill) => !['#000000', '#ffffff', 'none'].includes(fill))).toEqual([])
  })

  it('says in the picture which view it is (#156)', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}&view=hourglass`)
    const { svg } = await save()
    expect(svg.querySelector('title')?.textContent).toBe(
      'Family tree centered on Wren Larkspur (Hourglass)',
    )
  })

  it('saves the tree as it is now, after recentering', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    fireEvent.click(await box('Ivy Larkspur, about 1850 – 1921'))
    await waitFor(async () => {
      expect((await center()).getAttribute('aria-label')).toBe('Ivy Larkspur, about 1850 – 1921')
    })
    const { svg } = await save()
    expect(svg.querySelector('title')?.textContent).toBe(
      'Family tree centered on Ivy Larkspur (Whole family)',
    )
  })

  it('opens the browser’s print dialog with the Print button in Options', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    renderTree(`/trees/${TREE}?person=${WREN}`)
    const panel = await openOptions()
    fireEvent.click(within(panel).getByRole('button', { name: 'Print' }))
    expect(print).toHaveBeenCalledOnce()
  })

  it('keeps the picture to print outside the app, hidden from screen readers, while the tree is open', async () => {
    renderTree(`/trees/${TREE}?person=${WREN}`)
    await drawing()
    const copy = document.body.querySelector(':scope > [data-print-tree]')
    expect(copy?.getAttribute('aria-hidden')).toBe('true')
    expect(copy?.querySelector('svg > title')?.textContent).toBe(
      'Family tree centered on Wren Larkspur (Whole family)',
    )

    // Other pages print as they are.
    fireEvent.click(await center())
    expect(await screen.findByRole('heading', { level: 1, name: 'Wren Larkspur' })).toBeDefined()
    expect(document.body.querySelector('[data-print-tree]')).toBeNull()
  })
})
