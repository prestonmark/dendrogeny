import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileLinks } from '../photos/file-links.ts'
import { createTreePhotos, loadPhotosShown, savePhotosShown } from './tree-photos.ts'

// The main photos in the tree's boxes (#241): each is fetched once and kept as a data URL, which
// the screen, the print and the saved image all use. Made-up files.

const DATA = (text: string) => `data:image/jpeg;base64,${btoa(text)}`
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

function setUp() {
  const links = {
    get: vi.fn<FileLinks['get']>((fileId) =>
      Promise.resolve(`https://media.example.com/${fileId}`),
    ),
    forget: vi.fn<FileLinks['forget']>(),
  }
  const download = vi.fn((url: string) =>
    Promise.resolve(new Blob([url.split('/').at(-1) ?? ''], { type: 'image/jpeg' })),
  )
  return { links, download, photos: createTreePhotos(links, download) }
}

describe('loading', () => {
  it('fetches the small version of each, and keeps it as a data URL', async () => {
    const { links, photos } = setUp()
    expect(photos.get('a')).toBeUndefined()
    await photos.load(['a', 'b'])
    expect(photos.get('a')).toBe(DATA('a'))
    expect(photos.get('b')).toBe(DATA('b'))
    expect(links.get.mock.calls).toEqual([
      ['a', 'small'],
      ['b', 'small'],
    ])
  })

  it('fetches each only once, even when asked again while it loads', async () => {
    const { download, photos } = setUp()
    await Promise.all([photos.load(['a', 'a']), photos.load(['a'])])
    await photos.load(['a'])
    expect(download).toHaveBeenCalledOnce()
  })

  it('tells whoever is listening when one has loaded, until they stop', async () => {
    const { photos } = setUp()
    const listener = vi.fn()
    const stop = photos.subscribe(listener)
    await photos.load(['a'])
    expect(listener).toHaveBeenCalled()
    stop()
    listener.mockClear()
    await photos.load(['b'])
    expect(listener).not.toHaveBeenCalled()
  })

  it('fetches six at a time', async () => {
    const { download, photos } = setUp()
    const finish: (() => void)[] = []
    download.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish.push(() => {
            resolve(new Blob(['x']))
          })
        }),
    )
    const all = photos.load(Array.from({ length: 8 }, (_, n) => `file-${String(n)}`))
    await settled()
    expect(download).toHaveBeenCalledTimes(6)
    finish[0]?.()
    await vi.waitFor(() => {
      expect(download).toHaveBeenCalledTimes(7)
    })
    for (let next = 1; next < 8; next += 1) {
      await vi.waitFor(() => {
        expect(finish[next]).toBeDefined()
      })
      finish[next]?.()
    }
    await all
  })

  it('starts no more once they are no longer wanted, and can fetch them later', async () => {
    const { download, photos } = setUp()
    const moved = new AbortController()
    download.mockImplementationOnce(() => {
      moved.abort()
      return Promise.resolve(new Blob(['x']))
    })
    await photos.load(
      Array.from({ length: 20 }, (_, n) => `file-${String(n)}`),
      moved.signal,
    )
    expect(download.mock.calls.length).toBeLessThan(20)
    expect(photos.get('file-19')).toBeUndefined()
    await photos.load(['file-19'])
    expect(photos.get('file-19')).toBe(DATA('file-19'))
  })

  it('still fetches one that someone else wants too', async () => {
    const { photos } = setUp()
    const moved = new AbortController()
    const ids = Array.from({ length: 20 }, (_, n) => `file-${String(n)}`)
    const onScreen = photos.load(ids, moved.signal)
    const toPrint = photos.load(ids)
    moved.abort()
    await Promise.all([onScreen, toPrint])
    expect(ids.filter((each) => photos.get(each) === undefined)).toEqual([])
  })
})

describe('when one cannot be loaded', () => {
  it('tries once more with a new link', async () => {
    const { links, download, photos } = setUp()
    download.mockRejectedValueOnce(new Error('Expired'))
    await photos.load(['a'])
    expect(links.forget).toHaveBeenCalledWith('a', 'small')
    expect(photos.get('a')).toBe(DATA('a'))
  })

  it('then says so, without holding up the others, until asked for again', async () => {
    const { download, photos } = setUp()
    const working = download.getMockImplementation()
    download.mockImplementation((url) =>
      url.endsWith('/a') || !working ? Promise.reject(new Error('Offline')) : working(url),
    )
    await photos.load(['a', 'b'])
    expect(photos.get('a')).toBeNull()
    expect(photos.get('b')).toBe(DATA('b'))

    if (working) download.mockImplementation(working)
    await photos.load(['a'])
    expect(photos.get('a')).toBe(DATA('a'))
  })

  it('does not ask twice for a file the tree no longer has', async () => {
    const { links, download, photos } = setUp()
    links.get.mockResolvedValue(undefined)
    await photos.load(['a'])
    expect(photos.get('a')).toBeNull()
    expect(links.get).toHaveBeenCalledOnce()
    expect(download).not.toHaveBeenCalled()
  })
})

describe('whether photos are shown', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('is yes until turned off, which this browser remembers', () => {
    expect(loadPhotosShown()).toBe(true)
    savePhotosShown(false)
    expect(loadPhotosShown()).toBe(false)
    savePhotosShown(true)
    expect(loadPhotosShown()).toBe(true)
    // The usual choice leaves nothing behind.
    expect(localStorage).toHaveLength(0)
  })

  it('is yes when the browser keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Refused')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Refused')
    })
    expect(() => {
      savePhotosShown(false)
    }).not.toThrow()
    expect(loadPhotosShown()).toBe(true)
  })
})
