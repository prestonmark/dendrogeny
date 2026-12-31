import type { ImportJob, ImportProposal, Me, Role, TreeGraph } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import {
  CHILD,
  fakeApi,
  GRAPH,
  importJobs,
  inTurn,
  JOB,
  PARENT_A,
  PARENT_B,
  pending,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { fileId, IVY, PROPOSAL, reviewJobs, ROWAN, WREN } from '../testing/review.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { CHECK_MS } from './ReviewImportPage.tsx'

// Reviewing a merged import (#203), in the whole app. Made-up people.

const PATH = `/trees/${TREE}/imports/${JOB}`
const me = (role: Role): Me => ({
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
})

function pageApi(jobs: (ImportJob | Error)[], overrides: Partial<Api> = {}, role: Role = 'owner') {
  return fakeApi({
    fetchMe: () => Promise.resolve(me(role)),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchImport: inTurn<ImportJob>(...jobs),
    fetchProposal: () => Promise.resolve(PROPOSAL),
    applyImport: () => Promise.resolve(reviewJobs.applying),
    rematchImport: () => Promise.resolve(reviewJobs.matching),
    ...overrides,
  })
}

const title = (name: string) => screen.findByRole('heading', { level: 1, name })
const section = (name: string) => screen.findByRole('region', { name })
/** One of the file's people, to answer for. */
const answers = (name: string) => screen.findByRole('group', { name })
const choose = (group: HTMLElement, option: RegExp) => {
  fireEvent.click(within(group).getByRole('radio', { name: option }))
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const applied = (api: ReturnType<typeof pageApi>) => api.applyImport.mock.calls[0]?.[3]

beforeEach(() => {
  stubBrowser()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('before the review', () => {
  it.each(['editor', 'viewer'] as const)("isn't for a %s", async (role) => {
    const api = pageApi([reviewJobs.review], {}, role)
    renderApp(PATH, api)
    await title('Review import')
    expect(screen.getByText("Only the tree's owner can import into it.")).toBeTruthy()
    expect(api.fetchImport).not.toHaveBeenCalled()
  })

  it('shows the file being compared with the tree, then what was found', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = pageApi([importJobs.waiting, reviewJobs.matching, reviewJobs.review])
    renderApp(PATH, api)
    expect(await screen.findByText(/^Comparing the file with the tree/)).toBeTruthy()
    await vi.advanceTimersByTimeAsync(2 * CHECK_MS + 100)
    expect(await section('Almost certainly in the tree')).toBeTruthy()
    expect(screen.queryByText(/^Comparing the file/)).toBeNull()
    expect(api.fetchProposal).toHaveBeenCalledWith(reviewJobs.review.proposal.url)
  })

  it("says so when there's no such import", async () => {
    renderApp(PATH, pageApi([new ApiError(404, 'No import', 'not_found')]))
    expect(await screen.findByText("This import isn't here any more.")).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Import a file' }).getAttribute('href')).toBe(
      `/trees/${TREE}/manage`,
    )
  })

  it("asks for a new link when the proposal's has stopped working", async () => {
    const api = pageApi([reviewJobs.review], {
      fetchProposal: inTurn<ImportProposal>(new ApiError(403, 'Expired link'), PROPOSAL),
    })
    renderApp(PATH, api)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await section('Almost certainly in the tree')).toBeTruthy()
    expect(api.fetchImport).toHaveBeenCalledTimes(2)
  })
})

describe('what was found', () => {
  it('sums up how many are in the tree, new, or have facts that differ', async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    const table = await screen.findByRole('table', { name: '4 people in the file' })
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual([
      'Almost certainly in the tree1',
      'Probably in the tree1',
      'Possibly in the tree1',
      'New1',
      'With facts that differ1',
    ])
    expect(screen.getByText(/Nothing in the tree changes until you choose Apply/)).toBeTruthy()
    expect(screen.getByText(/January 2, 2027/)).toBeTruthy()
  })

  it('groups the matches by how sure they are, and lists who is new', async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    for (const [name, person] of [
      ['Almost certainly in the tree', 'Ivy Larkspur'],
      ['Probably in the tree', 'Rowan Larkspur'],
      ['Possibly in the tree', 'Wrennie Larkspur'],
    ] as const) {
      expect(within(await section(name)).getByRole('group', { name: person })).toBeTruthy()
    }
    const added = await section('New people')
    expect(added.textContent).toContain('Fern Larkspur')
    expect(within(added).queryByRole('radio')).toBeNull()
  })

  it('leaves out a group with no one in it', async () => {
    const matches = PROPOSAL.matches.filter(({ band }) => band !== 'possible')
    const fetchProposal = () => Promise.resolve({ ...PROPOSAL, matches })
    renderApp(PATH, pageApi([reviewJobs.review], { fetchProposal }))
    await section('Probably in the tree')
    expect(screen.queryByRole('region', { name: 'Possibly in the tree' })).toBeNull()
  })

  it("keeps the two apart when the file is this tree's own download, with the same IDs", async () => {
    const sameId = JSON.parse(
      JSON.stringify(PROPOSAL).replaceAll(ROWAN, PARENT_B),
    ) as ImportProposal
    renderApp(PATH, pageApi([reviewJobs.review], { fetchProposal: () => Promise.resolve(sameId) }))
    const rowan = await answers('Rowan Larkspur')
    expect(rowan.textContent).toContain('Birth: 1846 in the file, 1848 in the tree.')
  })

  it("shows the file's person beside the tree's, with why, and what differs", async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    const rowan = await answers('Rowan Larkspur')
    expect(rowan.textContent).toContain('In the file')
    expect(rowan.textContent).toContain('born 1846')
    expect(rowan.textContent).toContain('In the tree')
    expect(rowan.textContent).toContain('born 1848')
    expect(rowan.textContent).toContain('Partner of Ivy Larkspur')
    expect(rowan.textContent).toContain('Alike: same name, same partner')
    expect(rowan.textContent).toContain(
      "Birth: 1846 in the file, 1848 in the tree. The tree's stays.",
    )
    expect(within(rowan).getByRole('link', { name: 'Rowan Larkspur' }).getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_B}`,
    )

    const wren = await answers('Wrennie Larkspur')
    expect(wren.textContent).toContain('Unlike: different father')
    expect(wren.textContent).not.toContain("The tree's stays")
  })

  it('compares everything the two hold when asked', async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    const rowan = await answers('Rowan Larkspur')
    expect(within(rowan).queryByRole('table')).toBeNull()
    fireEvent.click(within(rowan).getByRole('button', { name: 'Compare all details' }))
    const row = within(rowan).getByRole('row', { name: /^Events/ })
    expect(row.textContent).toContain('1846')
    expect(row.textContent).toContain('1848')
    // The file's own family, not the tree's.
    expect(within(rowan).getByRole('row', { name: /^Children/ }).textContent).toContain(
      'Wrennie Larkspur',
    )
  })

  it('shows a long group a few at a time', async () => {
    const people = Array.from({ length: 25 }, (_, n) => ({
      id: fileId(n + 100),
      sex: 'unknown' as const,
      name: `Person ${String(n)} Larkspur`,
    }))
    const proposal: ImportProposal = {
      ...PROPOSAL,
      matches: [],
      file: { people, families: [] },
    }
    renderApp(
      PATH,
      pageApi([reviewJobs.review], { fetchProposal: () => Promise.resolve(proposal) }),
    )
    const added = await section('New people')
    const listed = () => within(added).getAllByRole('listitem').length
    expect(listed()).toBe(20)
    fireEvent.click(within(added).getByRole('button', { name: 'Show more' }))
    expect(listed()).toBe(25)
    expect(within(added).queryByRole('button', { name: 'Show more' })).toBeNull()
  })
})

describe('deciding', () => {
  it('starts with nothing decided, and says what Apply would do', async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    await answers('Ivy Larkspur')
    for (const radio of screen.getAllByRole<HTMLInputElement>('radio')) {
      expect(radio.checked).toBe(false)
    }
    const last = await section('Apply')
    expect(last.textContent).toContain('No one will be merged. 4 people will be added as new.')
    expect(last.textContent).toContain(
      "3 of them have a match you haven't answered. They'll be added as new.",
    )
    expect(last.textContent).toContain("can't be undone")
  })

  it('applies the matches accepted, and adds the others as new', async () => {
    const api = pageApi([reviewJobs.review])
    renderApp(PATH, api)
    choose(await answers('Ivy Larkspur'), /^The same person as Ivy Larkspur/)
    choose(await answers('Rowan Larkspur'), /^The same person/)
    // Changing your mind.
    choose(await answers('Rowan Larkspur'), /^Someone else/)
    const last = await section('Apply')
    expect(last.textContent).toContain('1 person will be merged. 3 people will be added as new.')
    expect(last.textContent).toContain("1 of them has a match you haven't answered.")

    fireEvent.click(button('Apply'))
    await waitFor(() => {
      expect(api.applyImport).toHaveBeenCalledTimes(1)
    })
    expect(api.applyImport).toHaveBeenCalledWith(TOKEN, TREE, JOB, {
      treeVersion: 7,
      accept: [{ file: IVY, person: PARENT_A }],
    })
  })

  it('accepts every sure match at once, and can take that back', async () => {
    const api = pageApi([reviewJobs.review])
    renderApp(PATH, api)
    const sure = await section('Almost certainly in the tree')
    fireEvent.click(within(sure).getByRole('button', { name: 'Accept all of these' }))
    expect(within(sure).getByRole<HTMLInputElement>('radio', { name: /^The same/ }).checked).toBe(
      true,
    )
    expect((await section('Apply')).textContent).toContain('1 person will be merged.')
    expect(within(sure).queryByRole('button', { name: 'Accept all of these' })).toBeNull()

    fireEvent.click(within(sure).getByRole('button', { name: 'Clear these answers' }))
    expect((await section('Apply')).textContent).toContain('No one will be merged.')
  })

  it('accepts every likely match at once too, but never the possible ones', async () => {
    const api = pageApi([reviewJobs.review])
    renderApp(PATH, api)
    const likely = await section('Probably in the tree')
    fireEvent.click(within(likely).getByRole('button', { name: 'Accept all of these' }))
    const possible = await section('Possibly in the tree')
    expect(within(possible).queryByRole('button', { name: 'Accept all of these' })).toBeNull()
    fireEvent.click(button('Apply'))
    await waitFor(() => {
      expect(applied(api)?.accept).toEqual([{ file: ROWAN, person: PARENT_B }])
    })
  })

  it("won't match two of the file's people with one in the tree", async () => {
    const [ivy] = PROPOSAL.matches
    if (!ivy) throw new Error('expected a match')
    const second = { ...ivy, file: WREN, band: 'possible' as const, score: 50 }
    const proposal = { ...PROPOSAL, matches: [ivy, second] }
    renderApp(
      PATH,
      pageApi([reviewJobs.review], { fetchProposal: () => Promise.resolve(proposal) }),
    )
    choose(await answers('Ivy Larkspur'), /^The same person/)
    const wren = await answers('Wrennie Larkspur')
    const same = within(wren).getByRole<HTMLInputElement>('radio', { name: /^The same person/ })
    expect(same.disabled).toBe(true)
    expect(wren.textContent).toContain('Already matched with Ivy Larkspur in the file.')
    choose(await answers('Ivy Larkspur'), /^Someone else/)
    expect(same.disabled).toBe(false)
  })

  it('offers each of several matches for one person', async () => {
    const [ivy] = PROPOSAL.matches
    if (!ivy) throw new Error('expected a match')
    const other = { ...ivy, person: CHILD, band: 'possible' as const, score: 50 }
    const proposal = { ...PROPOSAL, matches: [ivy, other] }
    const api = pageApi([reviewJobs.review], { fetchProposal: () => Promise.resolve(proposal) })
    renderApp(PATH, api)
    const group = await answers('Ivy Larkspur')
    expect(within(group).getAllByRole('radio')).toHaveLength(3)
    choose(group, /^The same person as Wren Larkspur/)
    fireEvent.click(button('Apply'))
    await waitFor(() => {
      expect(applied(api)?.accept).toEqual([{ file: IVY, person: CHILD }])
    })
  })

  it('remembers what was decided when the page is opened again', async () => {
    renderApp(PATH, pageApi([reviewJobs.review]))
    choose(await answers('Ivy Larkspur'), /^The same person/)
    cleanup()
    renderApp(PATH, pageApi([reviewJobs.review]))
    expect(
      within(await answers('Ivy Larkspur')).getByRole<HTMLInputElement>('radio', {
        name: /^The same person/,
      }).checked,
    ).toBe(true)
    // Only IDs: nobody's details stay in the browser.
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('Larkspur')
  })
})

describe('applying', () => {
  it('shows progress, then what was done, with links to those whose facts differed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = pageApi([reviewJobs.review, reviewJobs.applying, reviewJobs.done])
    renderApp(PATH, api)
    choose(await answers('Ivy Larkspur'), /^The same person/)
    fireEvent.click(button('Apply'))
    expect(await screen.findByText(/^Merging the file into the tree/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
    await vi.advanceTimersByTimeAsync(2 * CHECK_MS + 100)

    await title('Import finished')
    const table = screen.getByRole('table', { name: 'What changed in the tree' })
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual([
      'People merged2',
      'New people2',
      'People changed1',
      'New families0',
      'Families changed1',
      'New sources1',
      'Sources changed0',
    ])
    const differing = await section('Facts that differed')
    const [item, ...rest] = within(differing).getAllByRole('listitem')
    expect(rest).toEqual([])
    expect(item?.textContent).toBe('Rowan Larkspur: birth, parents')
    expect(within(differing).getByRole('link').getAttribute('href')).toBe(
      `/trees/${TREE}/people/${PARENT_B}`,
    )
    // The report on the file itself, as for any import.
    expect(screen.getByRole('table', { name: 'Imported' })).toBeTruthy()
    // The tree is loaded again, and what was decided is forgotten.
    expect(api.fetchGraph.mock.calls.length).toBeGreaterThan(1)
    expect(localStorage).toHaveLength(0)
  })

  it('says how many differed when there were too many to list', async () => {
    const { report } = reviewJobs.done
    const done: ImportJob = {
      ...reviewJobs.done,
      report: { ...report, merge: { ...report.merge, conflictCount: 900 } },
    }
    renderApp(PATH, pageApi([done]))
    expect((await section('Facts that differed')).textContent).toContain(
      'Only the first 2 of 900 are listed.',
    )
  })

  it('leaves that part out when nothing differed', async () => {
    const { report } = reviewJobs.done
    const merge = { ...report.merge, conflicts: [], conflictCount: 0 }
    renderApp(PATH, pageApi([{ ...reviewJobs.done, report: { ...report, merge } }]))
    await title('Import finished')
    expect(screen.queryByRole('region', { name: 'Facts that differed' })).toBeNull()
  })

  it('waits for an answer before it can be pressed again', async () => {
    const api = pageApi([reviewJobs.review], { applyImport: () => pending() })
    renderApp(PATH, api)
    await answers('Ivy Larkspur')
    fireEvent.click(button('Apply'))
    await waitFor(() => {
      expect(button(/^Apply/).disabled).toBe(true)
    })
  })

  it("keeps what was decided when it doesn't work", async () => {
    const applyImport = () => Promise.reject(new ApiError(500, 'Broken'))
    renderApp(PATH, pageApi([reviewJobs.review], { applyImport }))
    choose(await answers('Ivy Larkspur'), /^The same person/)
    fireEvent.click(button('Apply'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      "We couldn't start that. Please try again.",
    )
    expect((await section('Apply')).textContent).toContain('1 person will be merged.')
  })
})

describe('when the tree has changed since', () => {
  const CHANGED = /^The tree has changed since the file was compared with it/
  const later: TreeGraph = { ...GRAPH, treeVersion: 8 }

  it('says so before anything is decided, and compares again', async () => {
    const api = pageApi([reviewJobs.review], { fetchGraph: () => Promise.resolve(later) })
    renderApp(PATH, api)
    expect(await screen.findByText(CHANGED)).toBeTruthy()
    expect(button('Apply').disabled).toBe(true)
    fireEvent.click(button('Compare again'))
    expect(await screen.findByText(/^Comparing the file with the tree/)).toBeTruthy()
    expect(api.rematchImport).toHaveBeenCalledWith(TOKEN, TREE, JOB)
  })

  it('says so when Apply finds out, keeping the answers that still stand', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const again: ImportJob = {
      ...reviewJobs.review,
      treeVersion: 8,
      proposal: { ...reviewJobs.review.proposal, url: 'https://transfers.example.com/two' },
    }
    const withoutRowan = {
      ...PROPOSAL,
      matches: PROPOSAL.matches.filter(({ file }) => file !== ROWAN),
    }
    const api = pageApi([reviewJobs.review, again], {
      fetchGraph: inTurn<TreeGraph>(GRAPH, later),
      applyImport: () => Promise.reject(new ApiError(409, 'Changed', 'tree_changed')),
      fetchProposal: inTurn<ImportProposal>(PROPOSAL, withoutRowan),
    })
    renderApp(PATH, api)
    choose(await answers('Ivy Larkspur'), /^The same person/)
    choose(await answers('Rowan Larkspur'), /^The same person/)
    fireEvent.click(button('Apply'))
    expect(await screen.findByText(CHANGED)).toBeTruthy()

    fireEvent.click(button('Compare again'))
    await vi.advanceTimersByTimeAsync(CHECK_MS + 100)
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'Rowan Larkspur' })).toBeNull()
    })
    expect((await section('Apply')).textContent).toContain('1 person will be merged.')
    expect(screen.queryByText(CHANGED)).toBeNull()
  })

  it('offers to compare again when it kept changing meanwhile', async () => {
    const api = pageApi([importJobs.failed('tree_changed')])
    renderApp(PATH, api)
    expect(await screen.findByText(/^The tree kept changing/)).toBeTruthy()
    fireEvent.click(button('Compare again'))
    await waitFor(() => {
      expect(api.rematchImport).toHaveBeenCalledTimes(1)
    })
  })
})

describe('when it can no longer be reviewed', () => {
  it.each([
    ['expired', "This import wasn't reviewed within a week, so the file was deleted."],
    ['replaced', 'Another file was imported after this one, and took its place.'],
    ['unreadable_file', "This doesn't look like a GEDCOM file, or it couldn't be read."],
    [
      'timed_out',
      'The import took too long and stopped. Look at the tree before you try again: part of the file may have been added.',
    ],
  ] as const)('says why for %s, and offers to import again', async (failure, words) => {
    renderApp(PATH, pageApi([importJobs.failed(failure)]))
    expect(await screen.findByText(words)).toBeTruthy()
    // The file has gone, so there's nothing to compare again.
    expect(screen.queryByRole('button', { name: 'Compare again' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Import a file' })).toBeTruthy()
  })

  it('shows how it stands when Apply finds it has expired', async () => {
    const api = pageApi([reviewJobs.review, importJobs.failed('expired')], {
      applyImport: () => Promise.reject(new ApiError(409, 'Expired', 'expired')),
    })
    renderApp(PATH, api)
    await answers('Ivy Larkspur')
    fireEvent.click(button('Apply'))
    expect(await screen.findByText(/^This import wasn't reviewed within a week/)).toBeTruthy()
  })
})
