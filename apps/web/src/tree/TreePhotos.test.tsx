import type { TreeGraph } from '@dendrogeny/domain'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { Api } from '../api.ts'
import { TREE } from '../testing/fake-api.ts'
import { photosApi } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'

// Main photos in the tree's boxes, in print and in the saved image (#241), in the whole app.
// Made-up people and files.

const id = (kind: string, n: number) =>
  `${kind.repeat(8)}-${kind.repeat(4)}-4${kind.repeat(3)}-8${kind.repeat(3)}-${String(n).padStart(12, '0')}`
const personId = (n: number) => id('7', n)
const fileId = (n: number) => id('8', n)
const ROWAN = 100

/** Ivy and Rowan, who has no main photo, and their 30 children. Ivy and the children have one. */
const GRAPH: TreeGraph = {
  treeVersion: 1,
  people: [
    { id: personId(0), sex: 'female', name: 'Ivy Larkspur', mainPhoto: fileId(0) },
    { id: personId(ROWAN), sex: 'male', name: 'Rowan Larkspur' },
    ...Array.from({ length: 30 }, (_, n) => ({
      id: personId(n + 1),
      sex: 'unknown' as const,
      name: `Child ${String(n + 1)}`,
      mainPhoto: fileId(n + 1),
    })),
  ],
  families: [
    {
      id: id('9', 1),
      partners: [personId(0), personId(ROWAN)],
      children: Array.from({ length: 30 }, (_, n) => ({ personId: personId(n + 1) })),
    },
  ],
}

const url = (n: number) => `https://media.example.com/${fileId(n)}/small`
const data = (n: number) => `data:image/jpeg;base64,${btoa(fileId(n))}`
const picture = (address: string) =>
  Promise.resolve(new Blob([address.split('/').at(-2) ?? ''], { type: 'image/jpeg' }))

function renderTree(overrides: Partial<Api> = {}, who = 0) {
  const api = photosApi('viewer', {
    fetchGraph: () => Promise.resolve(GRAPH),
    downloadFile: picture,
    ...overrides,
  })
  return { api, ...renderApp(`/trees/${TREE}?person=${personId(who)}`, api) }
}

const drawing = () => screen.findByRole('group', { name: /^Family tree centered on/ })
const box = async (name: string) => within(await drawing()).getByRole('button', { name })
const pictures = (within: ParentNode) =>
  [...within.querySelectorAll('image')].map((image) => image.getAttribute('href'))
const printed = () => {
  const copy = document.body.querySelector(':scope > [data-print-tree]')
  if (!copy) throw new Error('No picture to print')
  return copy
}
async function openOptions() {
  fireEvent.click(await screen.findByRole('button', { name: 'Options' }))
  return screen.getByRole('group', { name: 'Tree options' })
}
/** Once the photos near the screen have loaded. */
const loaded = async () => {
  const ivy = await box('Ivy Larkspur')
  await waitFor(() => {
    expect(pictures(ivy)).toEqual([data(0)])
  })
}

let files: Blob[]
let print: MockInstance<typeof window.print>

beforeEach(() => {
  localStorage.clear()
  stubBrowser()
  // jsdom gives everything no size: the tree's frame is 800 by 600.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  )
  files = []
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (file: Blob) => {
      files.push(file)
      return 'blob:tree-picture'
    },
  })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
  localStorage.clear()
})

describe('on screen', () => {
  it("shows someone's main photo in their box, and nothing for someone without one", async () => {
    renderTree()
    await loaded()
    const rowan = await box('Rowan Larkspur')
    expect(rowan.querySelector('image, [data-photo]')).toBeNull()
    // The box is named as before: the photo adds nothing to what is read out.
    expect((await box('Ivy Larkspur')).textContent).toContain('Ivy Larkspur')
  })

  it('keeps every box the same size', async () => {
    renderTree()
    await loaded()
    const sizes = [...(await drawing()).querySelectorAll('[data-box] > rect:first-of-type')].map(
      (rect) => `${rect.getAttribute('width') ?? ''}x${rect.getAttribute('height') ?? ''}`,
    )
    expect(sizes).toHaveLength(32)
    expect(new Set(sizes)).toHaveLength(1)
  })

  it('holds its place while it loads, so the words do not move', async () => {
    let arrive: (file: Blob) => void = () => undefined
    renderTree({
      downloadFile: (address) =>
        address === url(0)
          ? new Promise((resolve) => {
              arrive = resolve
            })
          : picture(address),
    })
    const ivy = await box('Ivy Larkspur')
    const words = () =>
      [...ivy.querySelectorAll('tspan')].map((each) => [each.textContent, each.getAttribute('x')])
    expect(ivy.querySelector('[data-photo]')).not.toBeNull()
    expect(pictures(ivy)).toEqual([])
    const before = words()
    await waitFor(() => {
      expect(pictures(printed()).length).toBeGreaterThan(0)
    })
    arrive(new Blob([fileId(0)]))
    await loaded()
    expect(words()).toEqual(before)
  })

  it('loads only those near the screen, and more as the tree moves', async () => {
    const { api } = renderTree()
    await loaded()
    await waitFor(async () => {
      expect(pictures(await drawing()).length).toBeGreaterThan(3)
    })
    const first = api.downloadFile.mock.calls.length
    expect(first).toBeLessThan(15)
    expect(api.downloadFile).not.toHaveBeenCalledWith(url(30))

    // Along the children to the last, by keyboard.
    fireEvent.keyDown(await box('Ivy Larkspur'), { key: 'ArrowDown' })
    for (let step = 1; step < 30; step += 1) {
      const active = document.activeElement
      if (!active) throw new Error('Nothing has focus')
      fireEvent.keyDown(active, { key: 'ArrowRight' })
    }
    await waitFor(() => {
      expect(api.downloadFile).toHaveBeenCalledWith(url(30))
    })
    // None is fetched twice.
    const asked = api.downloadFile.mock.calls.map(([address]) => address)
    expect(new Set(asked).size).toBe(asked.length)
  })

  it('draws the box as if they had none when it cannot be loaded', async () => {
    renderTree({
      downloadFile: (address) =>
        address === url(0) ? Promise.reject(new Error('Offline')) : picture(address),
    })
    const ivy = await box('Ivy Larkspur')
    await waitFor(() => {
      expect(ivy.querySelector('[data-photo]')).toBeNull()
    })
    expect(ivy.textContent).toContain('Ivy Larkspur')
  })
})

describe('turning them off in Options', () => {
  const choice = async () =>
    within(await openOptions()).getByRole<HTMLInputElement>('checkbox', { name: 'Show photos' })

  it('takes them out of the boxes, the print and the saved image, and back', async () => {
    renderTree()
    await loaded()
    const show = await choice()
    expect(show.checked).toBe(true)
    fireEvent.click(show)
    expect(show.checked).toBe(false)
    expect((await drawing()).querySelector('image, [data-photo]')).toBeNull()
    expect(pictures(printed())).toEqual([])
    fireEvent.click(show)
    expect(pictures(await box('Ivy Larkspur'))).toEqual([data(0)])
  })

  it('is remembered, and then none are loaded', async () => {
    renderTree()
    await loaded()
    fireEvent.click(await choice())
    cleanup()

    const { api } = renderTree()
    expect((await choice()).checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    await waitFor(() => {
      expect(print).toHaveBeenCalled()
    })
    expect(api.fetchFileLinks).not.toHaveBeenCalled()
  })
})

describe('printing and saving', () => {
  const readText = (file: Blob | undefined) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => {
        resolve(reader.result as string)
      }
      if (file) reader.readAsText(file)
    })
  const all = [0, ...Array.from({ length: 30 }, (_, n) => n + 1)].map(data).sort()

  it('prints everyone’s, once those off screen have loaded too', async () => {
    renderTree()
    await loaded()
    let atPrint: (string | null)[] = []
    print.mockImplementation(() => {
      atPrint = pictures(printed())
    })
    fireEvent.click(within(await openOptions()).getByRole('button', { name: 'Print' }))
    expect(await screen.findByText('Getting the photos ready…')).toBeDefined()
    await waitFor(() => {
      expect(print).toHaveBeenCalledOnce()
    })
    expect(atPrint.sort()).toEqual(all)
    expect(screen.queryByText('Getting the photos ready…')).toBeNull()
  })

  it('leaves no gap in print for one that has not loaded, as when printing from the browser’s menu', async () => {
    renderTree({ downloadFile: () => new Promise(() => undefined) })
    await box('Ivy Larkspur')
    expect(printed().querySelector('image, [data-photo]')).toBeNull()
  })

  it('saves a file with every picture inside it, and no links', async () => {
    renderTree()
    fireEvent.click(within(await openOptions()).getByRole('button', { name: 'Save as image' }))
    await waitFor(() => {
      expect(files).toHaveLength(1)
    })
    const text = await readText(files[0])
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
    expect(svg.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(pictures(svg).sort()).toEqual(all)
    expect(text).not.toContain('https://')
    expect(text).not.toContain('blob:')
    expect(svg.querySelectorAll('[class], [style]')).toHaveLength(0)
  })

  it('still saves when some cannot be loaded, and says how many are missing', async () => {
    renderTree({
      downloadFile: (address) =>
        address === url(29) || address === url(30)
          ? Promise.reject(new Error('Offline'))
          : picture(address),
    })
    fireEvent.click(within(await openOptions()).getByRole('button', { name: 'Save as image' }))
    // Not by looking for the message, as searching this large page over and over is slow.
    await waitFor(() => {
      expect(files).toHaveLength(1)
    })
    expect(
      await screen.findByText("2 photos couldn't be loaded, so they were left out."),
    ).toBeDefined()
    expect(pictures(printed())).toHaveLength(29)
  })

  it('saves the tree as it is by then, when it was centered on someone else meanwhile', async () => {
    let arrive: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      arrive = resolve
    })
    renderTree({ downloadFile: (address) => held.then(() => picture(address)) })
    fireEvent.click(within(await openOptions()).getByRole('button', { name: 'Save as image' }))
    fireEvent.click(await box('Child 1'))
    await screen.findByRole('group', { name: 'Family tree centered on Child 1' })
    arrive()
    await waitFor(() => {
      expect(files).toHaveLength(1)
    })
    const text = await readText(files[0])
    expect(text).toContain('Family tree centered on Child 1')
  })
})
