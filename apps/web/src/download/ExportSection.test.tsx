import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { fakeApi, JOB, pending, TOKEN, TREE } from '../testing/fake-api.ts'
import { ExportSection } from './ExportSection.tsx'

afterEach(cleanup)

const EXPORTED = {
  exportId: JOB,
  url: 'https://transfers.example.com/exports/file.ged?X-Amz-Signature=sig',
  fileName: 'Ash Family 2026-12-26.ged',
  expiresAt: '2026-12-26T10:15:00.000Z',
}

function setUp(api = fakeApi()) {
  const download = vi.fn<(url: string) => void>()
  render(<ExportSection api={api} accessToken={TOKEN} treeId={TREE} download={download} />)
  return { api, download }
}

const button = () => screen.getByRole('button', { name: 'Download GEDCOM' })

describe('downloading an export', () => {
  it('prepares the file, starts the download, and offers its link in case it did not start', async () => {
    const { api, download } = setUp(fakeApi({ startExport: () => Promise.resolve(EXPORTED) }))
    fireEvent.click(button())

    const link = await screen.findByRole('link', { name: EXPORTED.fileName })
    expect(api.startExport).toHaveBeenCalledWith(TOKEN, TREE)
    expect(download).toHaveBeenCalledWith(EXPORTED.url)
    expect(link.getAttribute('href')).toBe(EXPORTED.url)
    expect(screen.getByText(/The link works for 15 minutes\./)).toBeDefined()
  })

  it('shows the file being prepared, without a second button', async () => {
    setUp(fakeApi({ startExport: () => pending() }))
    fireEvent.click(button())
    expect((await screen.findByRole('status')).textContent).toBe('Preparing the file…')
    expect(screen.queryByRole('button', { name: 'Download GEDCOM' })).toBeNull()
  })

  it('says so when the file could not be prepared, and lets the member try again', async () => {
    const { download } = setUp(
      fakeApi({ startExport: () => Promise.reject(new ApiError(500, 'internal_error')) }),
    )
    fireEvent.click(button())
    expect((await screen.findByRole('alert')).textContent).toBe(
      "The file couldn't be prepared. Please try again.",
    )
    expect(button()).toBeDefined()
    expect(download).not.toHaveBeenCalled()
  })

  it('asks the member to sign in again when the session has ended', async () => {
    setUp(fakeApi({ startExport: () => Promise.reject(new ApiError(401, 'unauthenticated')) }))
    fireEvent.click(button())
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your session has ended. Please sign in again.',
    )
  })
})
