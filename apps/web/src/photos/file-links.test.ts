import type { FileLinksResponse, FileVersion } from '@dendrogeny/domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFileLinks, type FetchFileLinks } from './file-links.ts'

// Links to view files (ADR 0015): asked for together, and kept until just before they stop working.

const NOW = new Date('2026-12-31T10:00:00.000Z')
const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`
const url = (fileId: string, version: FileVersion, time = 1) =>
  `https://media.example.com/${fileId}/${version}?${String(time)}`

/** Links that work for 15 minutes, numbered by the request that gave them. */
function linkApi({ without = [] as string[] } = {}) {
  let requests = 0
  return vi.fn<FetchFileLinks>((files) => {
    requests += 1
    const time = requests
    return Promise.resolve<FileLinksResponse>({
      links: files
        .filter(({ fileId }) => !without.includes(fileId))
        .map(({ fileId, version }) => ({ fileId, version, url: url(fileId, version, time) })),
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    })
  })
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
})

/** Waits for the answers, once the requests made together have been sent. */
async function answers<T>(...asked: Promise<T>[]) {
  const all = Promise.all(asked)
  await vi.advanceTimersByTimeAsync(100)
  return all
}

describe('links to view files', () => {
  it('are asked for in one request when several are wanted at once', async () => {
    const fetchLinks = linkApi()
    const links = createFileLinks(fetchLinks)
    expect(
      await answers(
        links.get(id(1), 'small'),
        links.get(id(2), 'small'),
        links.get(id(1), 'small'),
      ),
    ).toEqual([url(id(1), 'small'), url(id(2), 'small'), url(id(1), 'small')])
    expect(fetchLinks.mock.calls).toEqual([
      [
        [
          { fileId: id(1), version: 'small' },
          { fileId: id(2), version: 'small' },
        ],
      ],
    ])
  })

  it('are asked for 100 at a time, the most the API gives', async () => {
    const fetchLinks = linkApi()
    const links = createFileLinks(fetchLinks)
    const found = await answers(
      ...Array.from({ length: 150 }, (_, index) => links.get(id(index), 'small')),
    )
    expect(found.every((link) => link !== undefined)).toBe(true)
    expect(fetchLinks.mock.calls.map(([files]) => files.length)).toEqual([100, 50])
  })

  it('are used again until a minute before they stop working', async () => {
    const fetchLinks = linkApi()
    const links = createFileLinks(fetchLinks)
    await answers(links.get(id(1), 'small'))
    vi.setSystemTime(NOW.getTime() + 13 * 60_000)
    expect(await answers(links.get(id(1), 'small'))).toEqual([url(id(1), 'small', 1)])
    vi.setSystemTime(NOW.getTime() + 14.5 * 60_000)
    expect(await answers(links.get(id(1), 'small'))).toEqual([url(id(1), 'small', 2)])
  })

  it('are asked for afresh when one no longer works', async () => {
    const links = createFileLinks(linkApi())
    await answers(links.get(id(1), 'small'))
    links.forget(id(1), 'small')
    expect(await answers(links.get(id(1), 'small'))).toEqual([url(id(1), 'small', 2)])
  })

  it('are undefined for a file the tree no longer has', async () => {
    const links = createFileLinks(linkApi({ without: [id(1)] }))
    expect(await answers(links.get(id(1), 'small'), links.get(id(2), 'small'))).toEqual([
      undefined,
      url(id(2), 'small'),
    ])
  })

  it('can be asked for again after a request fails', async () => {
    const fetchLinks = linkApi()
    fetchLinks.mockRejectedValueOnce(new Error('Offline'))
    const links = createFileLinks(fetchLinks)
    const failed = expect(links.get(id(1), 'small')).rejects.toThrow('Offline')
    await vi.advanceTimersByTimeAsync(100)
    await failed
    expect(await answers(links.get(id(1), 'small'))).toEqual([url(id(1), 'small')])
  })
})
