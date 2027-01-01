import type { ClearJob } from '@dendrogeny/domain'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { clearJobs, fakeApi, inTurn, JOB, TOKEN, TREE } from '../testing/fake-api.ts'
import { ClearSection } from './ClearSection.tsx'

afterEach(cleanup)

const NAME = 'Ash Family'

function setUp(api = fakeApi()) {
  const onTreeChanged = vi.fn<() => void>()
  const view = render(
    <ClearSection
      api={api}
      accessToken={TOKEN}
      treeId={TREE}
      treeName={NAME}
      pollMs={1}
      onTreeChanged={onTreeChanged}
    />,
  )
  return { api, view, onTreeChanged }
}

const field = () => screen.getByLabelText(`Type the tree's name, ${NAME}, to confirm`)
const button = () => screen.getByRole('button', { name: 'Clear the tree' })
const type = (value: string) => {
  fireEvent.change(field(), { target: { value } })
}

/** An api that starts a clear, then answers fetchClear with the jobs given in turn. */
function clearing(...jobs: ClearJob[]) {
  return fakeApi({
    startClear: () => Promise.resolve(clearJobs.running),
    fetchClear: inTurn<ClearJob>(...jobs),
  })
}

describe('confirming', () => {
  it('says what clearing deletes and keeps, naming the tree', () => {
    setUp()
    expect(
      screen.getByText(
        `Clearing deletes every person, family, source, photo and document in ${NAME}, so you can import again. Its members stay. This can't be undone.`,
      ),
    ).toBeDefined()
  })

  it.each([
    ['nothing', ''],
    ['part of the name', 'Ash'],
    ['the name in other letter case', 'ash family'],
    ['the name with a space after it', `${NAME} `],
  ])('keeps the button disabled for %s', (_, value) => {
    setUp()
    type(value)
    expect(button().hasAttribute('disabled')).toBe(true)
  })

  it('enables the button for the exact name', () => {
    setUp()
    type(NAME)
    expect(button().hasAttribute('disabled')).toBe(false)
  })

  it('clears with the exact name typed, from the keyboard too', async () => {
    const { api } = setUp(clearing(clearJobs.done))
    type(NAME)
    fireEvent.submit(field())
    await screen.findByText(/^Cleared\./)
    expect(api.startClear).toHaveBeenCalledWith(TOKEN, TREE, NAME)
  })

  it("doesn't clear when the name doesn't match, even if the form is sent", () => {
    const { api } = setUp()
    type('Birch Family')
    fireEvent.submit(field())
    expect(api.startClear).not.toHaveBeenCalled()
  })
})

describe('clearing', () => {
  it('shows the clear under way', async () => {
    setUp(clearing(clearJobs.running))
    type(NAME)
    fireEvent.click(button())
    expect((await screen.findByRole('status')).textContent).toBe(
      'Clearing… A large tree can take a minute or two.',
    )
  })

  it('follows the job until it is done, then says what was deleted and empties the field', async () => {
    const api = clearing(clearJobs.running, clearJobs.running, clearJobs.done)
    setUp(api)
    type(NAME)
    fireEvent.click(button())

    expect((await screen.findByText(/^Cleared\./)).textContent).toBe(
      'Cleared. 40 people, 15 families and 3 sources were deleted.',
    )
    expect(api.fetchClear).toHaveBeenCalledWith(TOKEN, TREE, JOB)
    expect(api.fetchClear).toHaveBeenCalledTimes(3)
    expect((field() as HTMLInputElement).value).toBe('')
  })

  it.each([
    ['timed_out', 'Clearing stopped before it finished. Clear the tree again to delete the rest.'],
    [
      'internal_error',
      'Something went wrong while clearing. Clear the tree again to delete the rest.',
    ],
  ] as const)('explains a clear that failed with %s', async (failure, message) => {
    setUp(clearing(clearJobs.failed(failure)))
    type(NAME)
    fireEvent.click(button())
    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })

  it.each([
    ['import_in_progress', 'An import is running. Wait for it to finish, then clear the tree.'],
    ['clear_in_progress', 'The tree is already being cleared.'],
    ['clone_in_progress', 'The tree is still being copied. Wait for it to finish, then clear it.'],
  ])('explains a clear the API refuses with %s', async (code, message) => {
    setUp(fakeApi({ startClear: () => Promise.reject(new ApiError(409, code, code)) }))
    type(NAME)
    fireEvent.click(button())
    expect((await screen.findByRole('alert')).textContent).toBe(message)
  })
})

describe('telling the page the tree changed', () => {
  it.each([
    ['done', clearJobs.done],
    ['failed', clearJobs.failed('timed_out')],
  ])('happens once when a clear finishes %s, so the tree is loaded again', async (_, job) => {
    const { onTreeChanged } = setUp(clearing(clearJobs.running, job))
    type(NAME)
    fireEvent.click(button())
    await waitFor(() => {
      expect(onTreeChanged).toHaveBeenCalledTimes(1)
    })
  })

  it("doesn't happen while the clear runs, or when the API refuses it", async () => {
    const running = setUp(clearing(clearJobs.running))
    type(NAME)
    fireEvent.click(button())
    await screen.findByText(/^Clearing…/)
    expect(running.onTreeChanged).not.toHaveBeenCalled()
    cleanup()

    const refused = setUp(
      fakeApi({ startClear: () => Promise.reject(new ApiError(409, 'busy', 'clear_in_progress')) }),
    )
    type(NAME)
    fireEvent.click(button())
    await screen.findByRole('alert')
    expect(refused.onTreeChanged).not.toHaveBeenCalled()
  })
})
