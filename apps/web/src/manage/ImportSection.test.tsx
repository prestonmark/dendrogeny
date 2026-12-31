import { MAX_IMPORT_BYTES, type ImportJob } from '@dendrogeny/domain'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import {
  fakeApi,
  importJobs,
  inTurn,
  JOB,
  pending,
  STARTED,
  TOKEN,
  TREE,
} from '../testing/fake-api.ts'
import { ImportSection } from './ImportSection.tsx'

afterEach(cleanup)

function setUp(api = fakeApi()) {
  const onTreeChanged = vi.fn<() => void>()
  const view = render(
    <ImportSection
      api={api}
      accessToken={TOKEN}
      treeId={TREE}
      pollMs={1}
      onTreeChanged={onTreeChanged}
    />,
  )
  return { api, view, onTreeChanged }
}

function gedcomFile(size?: number) {
  const file = new File(['0 HEAD\n0 TRLR\n'], 'family.ged')
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size })
  return file
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText('GEDCOM file'), { target: { files: [file] } })
}

const importButton = () => screen.getByRole('button', { name: 'Import' })

/** An api that starts and uploads, then answers fetchImport with the jobs given in turn. */
function importing(...jobs: ImportJob[]) {
  return fakeApi({
    startImport: () => Promise.resolve(STARTED),
    uploadToStorage: () => Promise.resolve(),
    fetchImport: inTurn<ImportJob>(...jobs),
  })
}

describe('choosing a file', () => {
  it('offers a labelled picker for GEDCOM files and an Import button', () => {
    setUp()
    const input = screen.getByLabelText('GEDCOM file')
    expect(input.getAttribute('type')).toBe('file')
    expect(input.getAttribute('accept')).toBe('.ged,.gedcom')
    expect(importButton()).toBeDefined()
  })

  it('asks for a file before importing', () => {
    const { api } = setUp()
    fireEvent.click(importButton())
    expect(screen.getByRole('alert').textContent).toBe('Choose a GEDCOM file first.')
    expect(api.startImport).not.toHaveBeenCalled()
  })

  it('refuses a file over 20 MB without uploading it', () => {
    const { api } = setUp()
    choose(gedcomFile(MAX_IMPORT_BYTES + 1))
    fireEvent.click(importButton())
    expect(screen.getByRole('alert').textContent).toBe(
      'This file is larger than 20 MB, the largest that can be imported.',
    )
    expect(api.startImport).not.toHaveBeenCalled()
  })

  it('refuses an empty file', () => {
    const { api } = setUp()
    choose(gedcomFile(0))
    fireEvent.click(importButton())
    expect(screen.getByRole('alert').textContent).toBe('This file is empty.')
    expect(api.startImport).not.toHaveBeenCalled()
  })
})

describe('importing', () => {
  it("starts the import with the file's size, then uploads the file to the link given", async () => {
    const api = importing(importJobs.done)
    setUp(api)
    const file = gedcomFile()
    choose(file)
    fireEvent.click(importButton())

    await screen.findByRole('heading', { name: 'Imported' })
    expect(api.startImport).toHaveBeenCalledWith(TOKEN, TREE, file.size)
    expect(api.uploadToStorage).toHaveBeenCalledWith(STARTED.upload, file)
    expect(api.fetchImport).toHaveBeenCalledWith(TOKEN, TREE, JOB)
  })

  it('shows the upload under way, without a second Import button', async () => {
    const api = fakeApi({
      startImport: () => Promise.resolve(STARTED),
      uploadToStorage: () => pending(),
    })
    setUp(api)
    choose(gedcomFile())
    fireEvent.click(importButton())
    expect((await screen.findByRole('status')).textContent).toBe('Uploading the file…')
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it.each([
    ['waiting for the file to be picked up', importJobs.waiting],
    ['running', importJobs.running],
  ])('shows the import as under way while it is %s', async (_, job) => {
    setUp(importing(job))
    choose(gedcomFile())
    fireEvent.click(importButton())
    const status = await screen.findByText('Importing… A large file can take a minute or two.')
    // The acorn growing into an oak, for a job that can take a while (#178).
    expect(status.querySelector('svg')?.getAttribute('data-wait')).toBe('long')
  })

  it('follows the job until it is done, then shows the report', async () => {
    const api = importing(importJobs.waiting, importJobs.running, importJobs.done)
    setUp(api)
    choose(gedcomFile())
    fireEvent.click(importButton())

    await screen.findByRole('heading', { name: 'Imported' })
    expect(api.fetchImport).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('row', { name: 'People 40' })).toBeDefined()
  })

  it('stops following the job when the page closes', async () => {
    const api = importing(importJobs.running)
    const { view } = setUp(api)
    choose(gedcomFile())
    fireEvent.click(importButton())
    await screen.findByText(/Importing/)
    view.unmount()
    const calls = api.fetchImport.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(api.fetchImport.mock.calls.length).toBe(calls)
  })
})

describe('an import that fails', () => {
  it.each([
    ['unreadable_file', /doesn't look like a GEDCOM file/],
    ['unsupported_encoding', /old character set \(ANSEL\)/],
    ['tree_not_empty', /already has people in it\. Clear it first/],
    ['file_too_large', /larger than allowed/],
    ['record_too_large', /too large to store/],
    ['not_uploaded', /didn't arrive/],
    ['timed_out', /took too long/],
    ['internal_error', /Something went wrong/],
  ] as const)('explains %s, and lets the owner choose another file', async (failure, message) => {
    setUp(importing(importJobs.failed(failure)))
    choose(gedcomFile())
    fireEvent.click(importButton())
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(importButton()).toBeDefined()
  })
})

describe('an import the API refuses', () => {
  it.each([
    ['tree_not_empty', /already has people in it\. Clear it first/],
    ['import_in_progress', /Another import is already running/],
    ['clear_in_progress', /being cleared/],
    ['clone_in_progress', /still being copied/],
  ])('explains %s', async (code, message) => {
    const api = fakeApi({ startImport: () => Promise.reject(new ApiError(409, code, code)) })
    setUp(api)
    choose(gedcomFile())
    fireEvent.click(importButton())
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(api.uploadToStorage).not.toHaveBeenCalled()
  })

  it('asks the owner to sign in again when the session has ended', async () => {
    setUp(fakeApi({ startImport: () => Promise.reject(new ApiError(401, 'unauthenticated')) }))
    choose(gedcomFile())
    fireEvent.click(importButton())
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your session has ended. Please sign in again.',
    )
  })

  it("says so when the upload doesn't work", async () => {
    const api = fakeApi({
      startImport: () => Promise.resolve(STARTED),
      uploadToStorage: () => Promise.reject(new ApiError(400, 'upload refused')),
    })
    setUp(api)
    choose(gedcomFile())
    fireEvent.click(importButton())
    expect((await screen.findByRole('alert')).textContent).toBe(
      "The upload didn't work. Check your connection and try again.",
    )
    await waitFor(() => {
      expect(importButton()).toBeDefined()
    })
  })
})

describe('telling the page the tree changed', () => {
  it.each([
    ['done', importJobs.done],
    ['failed', importJobs.failed('unreadable_file')],
  ])('happens once when an import finishes %s, so the tree is loaded again', async (_, job) => {
    const { onTreeChanged } = setUp(importing(importJobs.running, job))
    choose(gedcomFile())
    fireEvent.click(importButton())
    await waitFor(() => {
      expect(onTreeChanged).toHaveBeenCalledTimes(1)
    })
  })

  it("doesn't happen when the API refuses the import", async () => {
    const { onTreeChanged } = setUp(
      fakeApi({
        startImport: () => Promise.reject(new ApiError(409, 'busy', 'tree_not_empty')),
      }),
    )
    choose(gedcomFile())
    fireEvent.click(importButton())
    await screen.findByRole('alert')
    expect(onTreeChanged).not.toHaveBeenCalled()
  })
})
