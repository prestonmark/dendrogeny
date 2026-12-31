import type { CurrentImport, Me, TreeGraph } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import {
  EMPTY_GRAPH,
  fakeApi,
  GRAPH,
  importJobs,
  JOB,
  STARTED,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { reviewJobs } from '../testing/review.ts'

// Importing from the Manage page into a tree that already has people (#203), in the whole app.

const ME: Me = {
  userId: 'user-1',
  trees: [{ treeId: TREE, name: 'Larkspur Family', role: 'owner' }],
}
const REVIEW = `/trees/${TREE}/imports/${JOB}`

function manageApi(overrides: Partial<Api> = {}, graph: TreeGraph = GRAPH) {
  return fakeApi({
    fetchMe: () => Promise.resolve(ME),
    fetchGraph: () => Promise.resolve(graph),
    fetchCurrentImport: () => Promise.resolve({}),
    startImport: () => Promise.resolve(STARTED),
    uploadToStorage: () => Promise.resolve(),
    fetchImport: () => Promise.resolve(reviewJobs.matching),
    ...overrides,
  })
}

async function importFile() {
  const file = new File(['0 HEAD\n0 TRLR\n'], 'family.ged')
  fireEvent.change(await screen.findByLabelText('GEDCOM file'), { target: { files: [file] } })
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
  return file
}

beforeEach(stubBrowser)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('importing into a tree with people in it', () => {
  it('says the file is compared with the tree first', async () => {
    renderApp(`/trees/${TREE}/manage`, manageApi())
    expect(await screen.findByText(/compared with the people already in this tree/)).toBeTruthy()
    expect(screen.queryByText(/Imports go into an empty tree/)).toBeNull()
  })

  it('uploads the file to be merged, then opens its review page', async () => {
    const api = manageApi()
    const { history } = renderApp(`/trees/${TREE}/manage`, api)
    const file = await importFile()
    await waitFor(() => {
      expect(history.location.pathname).toBe(REVIEW)
    })
    expect(api.startImport).toHaveBeenCalledWith(TOKEN, TREE, file.size, { merge: true })
    expect(api.uploadToStorage).toHaveBeenCalledWith(STARTED.upload, file)
    expect(await screen.findByText(/^Comparing the file with the tree/)).toBeTruthy()
  })

  it('is merged too when someone has added people since the page loaded', async () => {
    const api = manageApi(
      {
        startImport: vi
          .fn<Api['startImport']>()
          .mockRejectedValueOnce(new ApiError(409, 'Not empty', 'tree_not_empty'))
          .mockResolvedValue(STARTED),
      },
      EMPTY_GRAPH,
    )
    const { history } = renderApp(`/trees/${TREE}/manage`, api)
    const file = await importFile()
    await waitFor(() => {
      expect(history.location.pathname).toBe(REVIEW)
    })
    expect(api.startImport.mock.calls).toEqual([
      [TOKEN, TREE, file.size],
      [TOKEN, TREE, file.size, { merge: true }],
    ])
  })
})

describe('importing into an empty tree', () => {
  it('works as before, with its report on the page', async () => {
    const api = manageApi({ fetchImport: () => Promise.resolve(importJobs.done) }, EMPTY_GRAPH)
    const { history } = renderApp(`/trees/${TREE}/manage`, api)
    const file = await importFile()
    expect(await screen.findByRole('heading', { name: 'Imported' })).toBeTruthy()
    expect(api.startImport.mock.calls).toEqual([[TOKEN, TREE, file.size]])
    expect(history.location.pathname).toBe(`/trees/${TREE}/manage`)
  })
})

describe('an import already under way', () => {
  const withCurrent = (current: CurrentImport) =>
    manageApi({ fetchCurrentImport: () => Promise.resolve({ current }) })

  it('leads back to one waiting for review, and warns that another would replace it', async () => {
    const api = withCurrent({ id: JOB, state: 'review', expiresAt: '2027-01-02T12:00:00.000Z' })
    renderApp(`/trees/${TREE}/manage`, api)
    const link = await screen.findByRole('link', { name: 'Review import' })
    expect(link.getAttribute('href')).toBe(REVIEW)
    expect(
      screen.getByText('A file is waiting for your review until January 2, 2027.'),
    ).toBeTruthy()
    expect(screen.getByText('Importing another file takes its place.')).toBeTruthy()
  })

  it.each([
    ['matching', 'A file is being compared with the tree.'],
    ['applying', 'A file is being merged into the tree.'],
  ] as const)('leads back to one that is %s, without offering another', async (state, words) => {
    renderApp(`/trees/${TREE}/manage`, withCurrent({ id: JOB, state }))
    expect(await screen.findByText(words)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See how it is going' }).getAttribute('href')).toBe(
      REVIEW,
    )
    expect(screen.queryByLabelText('GEDCOM file')).toBeNull()
  })

  it('still offers an import when it cannot find out', async () => {
    const fetchCurrentImport = () => Promise.reject(new ApiError(500, 'Broken'))
    renderApp(`/trees/${TREE}/manage`, manageApi({ fetchCurrentImport }))
    expect(await screen.findByLabelText('GEDCOM file')).toBeTruthy()
  })
})
