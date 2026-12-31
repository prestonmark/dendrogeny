import type { ClearJob } from '@dendrogeny/domain'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { clearJobs, fakeApi, inTurn, JOB, TOKEN, TREE } from '../testing/fake-api.ts'
import { DeleteSection } from './DeleteSection.tsx'

// Deleting a whole tree from its Manage page (#109). Made-up tree.

afterEach(cleanup)

const NAME = 'Ash Family'

function setUp(api = fakeApi(), { ownsAnotherTree = true } = {}) {
  const onDeleted = vi.fn<() => void>()
  render(
    <DeleteSection
      api={api}
      accessToken={TOKEN}
      treeId={TREE}
      treeName={NAME}
      ownsAnotherTree={ownsAnotherTree}
      pollMs={1}
      onDeleted={onDeleted}
    />,
  )
  return { api, onDeleted }
}

const field = () => screen.getByLabelText(`Type the tree's name, ${NAME}, to confirm`)
const button = () => screen.getByRole('button', { name: 'Delete the tree' })
const type = (value: string) => {
  fireEvent.change(field(), { target: { value } })
}
const confirmAndDelete = () => {
  type(NAME)
  fireEvent.click(button())
}

/** An api that starts a deletion, then answers fetchDeletion with the jobs given in turn. */
function deleting(...jobs: ClearJob[]) {
  return fakeApi({
    startDeletion: () => Promise.resolve(clearJobs.running),
    fetchDeletion: inTurn<ClearJob>(...jobs),
  })
}

describe('confirming', () => {
  it('says what deleting removes, naming the tree', () => {
    setUp()
    expect(
      screen.getByText(
        `Deleting removes ${NAME} and everything in it, for every member. This can't be undone.`,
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

  it("explains, without a form, that the only tree someone owns can't be deleted", () => {
    setUp(fakeApi(), { ownsAnotherTree: false })
    expect(
      screen.getByText(
        'This is the only tree you own. Create another tree before deleting this one, so you can still create trees.',
      ),
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Delete the tree' })).toBeNull()
  })
})

describe('deleting', () => {
  it('starts the deletion with the typed name, says so, and follows it until it is done', async () => {
    const { api, onDeleted } = setUp(deleting(clearJobs.running, clearJobs.done))
    confirmAndDelete()
    expect(
      await screen.findByText('Deleting… A large tree can take a minute or two.'),
    ).toBeDefined()
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledTimes(1)
    })
    expect(api.startDeletion).toHaveBeenCalledWith(TOKEN, TREE, NAME)
    expect(api.fetchDeletion).toHaveBeenCalledWith(TOKEN, TREE, JOB)
    expect(api.fetchDeletion).toHaveBeenCalledTimes(2)
  })

  it('says when it failed part way, leaving the tree to delete again', async () => {
    const { onDeleted } = setUp(deleting(clearJobs.failed('timed_out')))
    confirmAndDelete()
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Deleting stopped before it finished. Delete the tree again to remove the rest.',
    )
    expect(onDeleted).not.toHaveBeenCalled()
    expect(field()).toBeDefined()
  })

  it.each([
    [
      'last_owned_tree',
      'This is the only tree you own. Create another tree before deleting this one, so you can still create trees.',
    ],
    ['import_in_progress', 'An import is running. Wait for it to finish, then delete the tree.'],
    ['clear_in_progress', 'The tree is being cleared. Wait for it to finish, then delete it.'],
    ['clone_in_progress', 'The tree is still being copied. Wait for it to finish, then delete it.'],
  ])('explains a refusal, %s', async (code, message) => {
    const { onDeleted } = setUp(
      fakeApi({ startDeletion: () => Promise.reject(new ApiError(409, 'refused', code)) }),
    )
    confirmAndDelete()
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('asks the person to sign in again when the session has ended', async () => {
    setUp(fakeApi({ startDeletion: () => Promise.reject(new ApiError(401, 'ended')) }))
    confirmAndDelete()
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your session has ended. Please sign in again.',
    )
  })

  it("says when it can't check on the deletion", async () => {
    setUp(
      fakeApi({
        startDeletion: () => Promise.resolve(clearJobs.running),
        fetchDeletion: () => Promise.reject(new ApiError(500, 'broken')),
      }),
    )
    confirmAndDelete()
    expect((await screen.findByRole('alert')).textContent).toBe(
      "We couldn't check on the deletion. Reload the page to see how it went.",
    )
  })
})
