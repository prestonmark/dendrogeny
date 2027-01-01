import {
  parseDate,
  type Change,
  type ChangesResponse,
  type MediaFormat,
  type Person,
  type Role,
} from '@dendrogeny/domain'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api } from '../api.ts'
import { fakeApi, GRAPH, PARENT_A, PARENT_B, pending, TREE } from '../testing/fake-api.ts'
import { REGISTER } from '../testing/photos.ts'
import { renderApp, stubBrowser } from '../testing/render-app.tsx'
import { prepareFile, type Preparation } from './prepare.ts'

// Adding photos and documents to a person (#238), in the whole app. Made-up people and files.
// Making them ready needs a real browser: see e2e/person-photos.spec.ts.

vi.mock(import('./prepare.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareFile: vi.fn(),
}))

const PAGE = `/trees/${TREE}/people/${PARENT_A}`
const ADD_PAGE = `${PAGE}/photos/new`
const HEADING = 'Add photos or documents'

const photo = (name: string) => new File([`photo ${name}`], name, { type: 'image/jpeg' })
const pdf = (name: string) => new File(['%PDF-'], name, { type: 'application/pdf' })

function prepared(file: File): Preparation {
  if (file.name.endsWith('.heic')) return { ok: false, reason: 'heic' }
  if (file.name.endsWith('.pdf')) return { ok: true, format: 'pdf', versions: { original: file } }
  const small = new Blob(['small'], { type: 'image/jpeg' })
  return {
    ok: true,
    format: 'jpeg',
    width: 30,
    height: 20,
    ...(file.name === 'mill.jpg' && { date: parseDate('5 JUN 1987').date }),
    versions: { original: file, preview: small, small },
  }
}

const SAVED: ChangesResponse = { treeVersion: 8, records: [] }

function addApi(overrides: Partial<Api> = {}, role: Role = 'editor') {
  let files = 0
  const formats = new Map<string, MediaFormat>()
  return fakeApi({
    fetchMe: () =>
      Promise.resolve({
        userId: 'user-1',
        trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
      }),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchPerson: (_token, _tree, personId) =>
      Promise.resolve<Person>({ id: personId, sex: 'unknown', names: [], version: 1 }),
    fetchFamily: (_token, _tree, familyId) =>
      Promise.resolve({ id: familyId, partners: [PARENT_A, PARENT_B], children: [], version: 1 }),
    startFileUpload: (_token, _tree, { format }) => {
      files += 1
      const fileId = `66666666-6666-4666-8666-${String(files).padStart(12, '0')}`
      formats.set(fileId, format)
      const link = { url: 'https://media.example.com/', fields: { key: fileId } }
      return Promise.resolve({
        fileId,
        uploads: { original: link, ...(format !== 'pdf' && { preview: link, small: link }) },
        expiresAt: '2026-12-31T10:15:00.000Z',
      })
    },
    uploadToStorage: () => Promise.resolve(),
    checkFile: (_token, _tree, fileId) =>
      Promise.resolve({ fileId, format: formats.get(fileId) ?? 'jpeg', size: 9 }),
    saveChanges: () => Promise.resolve(SAVED),
    ...overrides,
  })
}

/** Opens the page and chooses the files, once each has been made ready. */
async function choose(...files: File[]) {
  const input = await screen.findByLabelText('Choose photos or PDFs')
  fireEvent.change(input, { target: { files } })
  await waitFor(() => {
    expect(prepareFile).toHaveBeenCalledTimes(files.length)
    expect(screen.queryByText('Getting it ready…')).toBeNull()
  })
}

const card = (name: string) => within(screen.getByRole('group', { name }))
const field = (name: string, label: string) =>
  card(name).getByRole<HTMLInputElement>('textbox', { name: label })
const type = (name: string, label: string, value: string) => {
  fireEvent.change(field(name, label), { target: { value } })
}
const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
}
/** The photo or document each save made, with the people it was linked to. */
const savedBy = (api: ReturnType<typeof addApi>) =>
  api.saveChanges.mock.calls.map(([, , changes]: [string, string, Change[], ...unknown[]]) => ({
    media: changes.flatMap((change) =>
      change.action === 'create' && change.type === 'media' ? [change.record] : [],
    )[0],
    people: changes.flatMap((change) =>
      change.action === 'update' && change.type === 'person' ? [change.record.id] : [],
    ),
  }))

beforeEach(() => {
  stubBrowser()
  vi.mocked(prepareFile).mockImplementation((file) => Promise.resolve(prepared(file as File)))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.mocked(prepareFile).mockReset()
})

describe('opening the page', () => {
  it('shows a viewer who can add, and how to get back, without the form', async () => {
    renderApp(ADD_PAGE, addApi({}, 'viewer'))
    await screen.findByRole('heading', { level: 1, name: HEADING })
    expect(
      screen.getByText('Only editors and owners can add photos and documents to this tree.'),
    ).toBeDefined()
    expect(screen.queryByLabelText('Choose photos or PDFs')).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to their page' }).getAttribute('href')).toBe(PAGE)
  })

  it('says when no one has this address', async () => {
    renderApp(`/trees/${TREE}/people/nobody/photos/new`, addApi())
    expect(await screen.findByRole('heading', { name: 'Person not found' })).toBeDefined()
  })

  it("says what can be chosen, and that a photo's location is removed", async () => {
    renderApp(ADD_PAGE, addApi())
    const input = await screen.findByLabelText<HTMLInputElement>('Choose photos or PDFs')
    expect(input.multiple).toBe(true)
    expect(input.accept).toContain('image/jpeg')
    expect(screen.getByText(/up to 25 MB/)).toBeDefined()
    expect(screen.getByText(/where a photo was taken is removed/i)).toBeDefined()
  })
})

describe('choosing files', () => {
  it('shows each with its details to fill in, and sends nothing yet', async () => {
    const api = addApi()
    renderApp(ADD_PAGE, api)
    await choose(photo('mill.jpg'), pdf('letter.pdf'))
    expect(field('mill.jpg', 'Date').value).toBe('5 June 1987')
    expect(field('letter.pdf', 'Date').value).toBe('')
    // The site's rules allow data: pictures, and not blob: ones.
    await waitFor(() => {
      expect(card('mill.jpg').getByRole<HTMLImageElement>('presentation').src).toMatch(/^data:/)
    })
    expect(screen.getByRole('button', { name: 'Add 2 files' })).toBeDefined()
    expect(api.startFileUpload).not.toHaveBeenCalled()
  })

  it('makes them ready one at a time, as a large photo needs a lot of memory', async () => {
    const finish: (() => void)[] = []
    vi.mocked(prepareFile).mockImplementation(
      (file) =>
        new Promise((resolve) => {
          finish.push(() => {
            resolve(prepared(file as File))
          })
        }),
    )
    renderApp(ADD_PAGE, addApi())
    fireEvent.change(await screen.findByLabelText('Choose photos or PDFs'), {
      target: { files: [photo('a.jpg'), photo('b.jpg')] },
    })
    await waitFor(() => {
      expect(finish).toHaveLength(1)
    })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add 2 files' }).disabled).toBe(
      true,
    )
    act(() => {
      finish[0]?.()
    })
    await waitFor(() => {
      expect(finish).toHaveLength(2)
    })
  })

  it('says why one cannot be added, and leaves it out', async () => {
    const api = addApi()
    renderApp(ADD_PAGE, api)
    await choose(photo('old.heic'), photo('mill.jpg'))
    expect(card('old.heic').getByRole('alert').textContent).toContain('HEIC')
    press('Add 1 file')
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(api.startFileUpload).toHaveBeenCalledTimes(1)
  })

  it('removes one, and adds more to those already chosen', async () => {
    renderApp(ADD_PAGE, addApi())
    await choose(photo('a.jpg'), photo('b.jpg'))
    press('Remove a.jpg')
    expect(screen.queryByRole('group', { name: 'a.jpg' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Choose photos or PDFs'), {
      target: { files: [photo('c.jpg')] },
    })
    expect(await screen.findByRole('group', { name: 'c.jpg' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'b.jpg' })).toBeDefined()
  })

  it('takes 20 at a time', async () => {
    renderApp(ADD_PAGE, addApi())
    const files = Array.from({ length: 22 }, (_, index) => photo(`${String(index + 1)}.jpg`))
    fireEvent.change(await screen.findByLabelText('Choose photos or PDFs'), { target: { files } })
    expect(await screen.findByRole('group', { name: '20.jpg' })).toBeDefined()
    expect(screen.queryByRole('group', { name: '21.jpg' })).toBeNull()
    expect(screen.getByText(/20 at a time/).textContent).toContain('2 were left out')
  })
})

describe('the details of a file', () => {
  it('has a Today button for an empty date', async () => {
    renderApp(ADD_PAGE, addApi())
    await choose(photo('mill.jpg'), photo('fair.jpg'))
    expect(card('mill.jpg').queryByRole('button', { name: 'Today' })).toBeNull()
    fireEvent.click(card('fair.jpg').getByRole('button', { name: 'Today' }))
    expect(field('fair.jpg', 'Date').value).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4}$/)
    expect(card('fair.jpg').queryByRole('button', { name: 'Today' })).toBeNull()
    expect(document.activeElement).toBe(field('fair.jpg', 'Date'))
  })

  it('stops an impossible date before anything is sent', async () => {
    const api = addApi()
    renderApp(ADD_PAGE, api)
    await choose(photo('mill.jpg'), photo('fair.jpg'))
    type('fair.jpg', 'Date', '30 February 1987')
    press('Add 2 files')
    expect(field('fair.jpg', 'Date').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field('fair.jpg', 'Date'))
    expect(api.startFileUpload).not.toHaveBeenCalled()
  })

  it('links other people, once each, and can unlink them', async () => {
    const api = addApi()
    renderApp(ADD_PAGE, api)
    await choose(photo('mill.jpg'))
    expect(card('mill.jpg').getByText('Ivy Larkspur')).toBeDefined()
    const add = async (name: string) => {
      const input = card('mill.jpg').getByRole('combobox', { name: 'Who else is in it?' })
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: name } })
      fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }))
    }
    await add('Rowan Larkspur')
    await add('Wren Larkspur')
    await add('Rowan Larkspur')
    fireEvent.click(card('mill.jpg').getByRole('button', { name: 'Unlink Wren Larkspur' }))
    press('Add 1 file')
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(savedBy(api)[0]?.people).toEqual([PARENT_A, PARENT_B])
  })
})

describe('families and sources (#242)', () => {
  const sources = () => Promise.resolve({ sources: [{ id: REGISTER, title: 'Mill register' }] })
  const link = async (label: string, text: string, option: RegExp) => {
    const input = await card('mill.jpg').findByRole('combobox', { name: label })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: text } })
    fireEvent.click(await screen.findByRole('option', { name: option }))
  }
  const open = () => {
    fireEvent.click(card('mill.jpg').getByRole('button', { name: 'Link a family or source' }))
  }

  it('can be linked too, in the same change', async () => {
    const api = addApi({
      fetchSources: sources,
      fetchSource: () => Promise.resolve({ id: REGISTER, title: 'Mill register', version: 2 }),
    })
    renderApp(ADD_PAGE, api)
    await choose(photo('mill.jpg'))
    expect(card('mill.jpg').queryByRole('combobox', { name: 'Link a family' })).toBeNull()
    open()
    await link('Link a family', 'rowan', /^Ivy Larkspur and Rowan Larkspur/)
    await link('Link a source', 'regis', /^Mill register/)
    expect(
      card('mill.jpg').getByRole('button', { name: 'Unlink Ivy Larkspur and Rowan Larkspur' }),
    ).toBeDefined()
    press('Add 1 file')
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    const changes = api.saveChanges.mock.calls[0]?.[2] ?? []
    expect(changes.map(({ type }) => type)).toEqual(['media', 'person', 'family', 'source'])
  })

  it('offers no sources in a tree without any', async () => {
    renderApp(ADD_PAGE, addApi({ fetchSources: () => Promise.resolve({ sources: [] }) }))
    await choose(photo('mill.jpg'))
    open()
    expect(await card('mill.jpg').findByRole('combobox', { name: 'Link a family' })).toBeDefined()
    expect(card('mill.jpg').queryByRole('combobox', { name: 'Link a source' })).toBeNull()
  })

  it('takes 50 links in all, of any kind', async () => {
    const people = Array.from({ length: 49 }, (_, n) => ({
      id: `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`,
      sex: 'unknown' as const,
      name: `Person${String(n).padStart(2, '0')}`,
    }))
    const graph = { ...GRAPH, people: [...GRAPH.people, ...people] }
    renderApp(ADD_PAGE, addApi({ fetchGraph: () => Promise.resolve(graph), fetchSources: sources }))
    await choose(photo('mill.jpg'))
    open()
    await link('Link a family', 'rowan', /^Ivy Larkspur and Rowan Larkspur/)
    // With Ivy and the family, 48 more are 50.
    for (const { name } of people.slice(0, 48)) {
      await link('Who else is in it?', name, new RegExp(name))
    }
    expect(card('mill.jpg').getByText(/the most that can be linked/)).toBeDefined()
    expect(card('mill.jpg').queryByRole('combobox')).toBeNull()
  })
})

describe('from the page of all photos (#242)', () => {
  const ALL = `/trees/${TREE}/media`

  it('links no one unless asked, and goes back there saying what was added', async () => {
    const api = addApi({
      fetchMedia: () => Promise.resolve({ treeVersion: 7, media: [] }),
      fetchSources: () => Promise.resolve({ sources: [] }),
    })
    const { history } = renderApp(`${ALL}/new`, api)
    await screen.findByRole('heading', { level: 1, name: HEADING })
    await choose(photo('mill.jpg'))
    press('Add 1 file')
    await screen.findByRole('heading', { level: 1, name: 'Photos and documents' })
    expect(history.location.pathname).toBe(ALL)
    expect(screen.getByText('1 photo added.')).toBeDefined()
    expect(savedBy(api)).toEqual([{ media: expect.anything() as unknown, people: [] }])
  })

  it('tells a viewer who can add, and how to get back', async () => {
    renderApp(`${ALL}/new`, addApi({}, 'viewer'))
    expect(await screen.findByText(/^Only editors and owners can add/)).toBeDefined()
    expect(
      screen.getByRole('link', { name: 'Back to all photos and documents' }).getAttribute('href'),
    ).toBe(ALL)
  })
})

describe('adding the files', () => {
  it("saves each with its details, then says so on the person's page", async () => {
    const api = addApi()
    const { history } = renderApp(ADD_PAGE, api)
    await choose(photo('mill.jpg'), pdf('letter.pdf'))
    type('mill.jpg', 'Title', 'Outside the mill')
    type('mill.jpg', 'Place', 'Little Fenwick')
    type('letter.pdf', 'Note', 'Found in a drawer.')
    press('Add 2 files')
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(history.location.pathname).toBe(PAGE)
    expect(screen.getByText('1 photo and 1 document added.')).toBeDefined()
    const saved = savedBy(api)
    expect(saved).toHaveLength(2)
    expect(saved.find(({ media }) => media?.format === 'jpeg')?.media).toMatchObject({
      title: 'Outside the mill',
      place: { name: 'Little Fenwick' },
      date: parseDate('5 JUN 1987').date,
      width: 30,
      height: 20,
    })
    expect(saved.find(({ media }) => media?.format === 'pdf')?.media).toMatchObject({
      notes: ['Found in a drawer.'],
    })
    // Loaded at first, then once more when all are saved.
    expect(api.fetchGraph).toHaveBeenCalledTimes(2)
  })

  it('shows how far each has got, and locks the form meanwhile', async () => {
    let report: ((sent: number) => void) | undefined
    const api = addApi({
      uploadToStorage: (_link, _file, onProgress) => {
        report ??= onProgress
        return pending()
      },
    })
    renderApp(ADD_PAGE, api)
    await choose(pdf('letter.pdf'))
    press('Add 1 file')
    const bar = await card('letter.pdf').findByRole('progressbar', { name: 'Sending letter.pdf' })
    act(() => {
      report?.(3)
    })
    await waitFor(() => {
      expect(bar.getAttribute('aria-valuenow')).toBe('60')
    })
    expect(screen.queryByRole('button', { name: 'Remove letter.pdf' })).toBeNull()
    expect(field('letter.pdf', 'Title').matches(':disabled')).toBe(true)
  })

  it('saves one at a time, so that they do not get in each other’s way', async () => {
    let [now, most] = [0, 0]
    const api = addApi({
      saveChanges: async () => {
        now += 1
        most = Math.max(most, now)
        await new Promise((resolve) => setTimeout(resolve, 5))
        now -= 1
        return SAVED
      },
    })
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'))
    press('Add 3 files')
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(api.saveChanges).toHaveBeenCalledTimes(3)
    expect(most).toBe(1)
  })

  it('saves them in the order they were chosen, however long each takes to send', async () => {
    let finishFirst: (() => void) | undefined
    const api = addApi({
      uploadToStorage: (upload) =>
        upload.fields.key?.endsWith('1')
          ? new Promise((resolve) => {
              finishFirst = resolve
            })
          : Promise.resolve(),
    })
    renderApp(ADD_PAGE, api)
    await choose(pdf('a.pdf'), pdf('b.pdf'))
    type('a.pdf', 'Title', 'First')
    type('b.pdf', 'Title', 'Second')
    press('Add 2 files')
    await screen.findByText(/^Sent/)
    act(() => {
      finishFirst?.()
    })
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(savedBy(api).map(({ media }) => media?.title)).toEqual(['First', 'Second'])
  })

  it('carries on when one fails, says why, and tries only that one again', async () => {
    const api = addApi()
    api.checkFile.mockRejectedValueOnce(new ApiError(409, 'full', 'storage_full'))
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'), photo('b.jpg'))
    press('Add 2 files')
    expect((await screen.findByRole('alert')).textContent).toContain('no room left')
    expect(await screen.findByText('Added')).toBeDefined()
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
    fireEvent.click(await screen.findByRole('button', { name: 'Try 1 file again' }))
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(screen.getByText('2 photos added.')).toBeDefined()
    expect(api.startFileUpload).toHaveBeenCalledTimes(3)
    expect(api.saveChanges).toHaveBeenCalledTimes(2)
  })

  it("doesn't send a file again when only saving it failed", async () => {
    const api = addApi()
    api.saveChanges.mockRejectedValueOnce(new ApiError(409, 'busy', 'import_in_progress'))
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'))
    press('Add 1 file')
    expect((await screen.findByRole('alert')).textContent).toContain('busy with an import')
    fireEvent.click(await screen.findByRole('button', { name: 'Try 1 file again' }))
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(api.startFileUpload).toHaveBeenCalledTimes(1)
    const [first, second] = savedBy(api)
    expect(second?.media?.id).toBe(first?.media?.id)
  })

  it('sends a file again when it was no longer kept', async () => {
    const api = addApi()
    api.saveChanges.mockImplementationOnce((_token, _tree, [change]) => {
      const mediaId = change?.action === 'create' ? change.record.id : ''
      const conflicts = [{ type: 'media' as const, id: mediaId, reason: 'file_missing' as const }]
      return Promise.reject(new ApiError(409, 'gone', 'conflict', conflicts))
    })
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'))
    press('Add 1 file')
    expect((await screen.findByRole('alert')).textContent).toContain("wasn't kept")
    expect(api.saveChanges).toHaveBeenCalledTimes(1)
    fireEvent.click(await screen.findByRole('button', { name: 'Try 1 file again' }))
    await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })
    expect(api.startFileUpload).toHaveBeenCalledTimes(2)
  })

  it.each<[string, Partial<Record<'checkFile' | 'fetchPerson' | 'saveChanges', Error>>, RegExp]>([
    [
      'the file is refused',
      { checkFile: new ApiError(422, 'no', 'file_refused') },
      /can't be kept/,
    ],
    ['it never arrived', { checkFile: new ApiError(409, 'no', 'not_uploaded') }, /didn't arrive/],
    ['the role was taken away', { saveChanges: new ApiError(403, 'no') }, /can no longer add/],
    ['the session ended', { checkFile: new ApiError(401, 'no') }, /sign in again/i],
    [
      'others keep changing the same people',
      { saveChanges: new ApiError(409, 'no', 'conflict') },
      /Someone else is changing/,
    ],
    [
      'someone linked was deleted',
      { fetchPerson: new ApiError(404, 'gone') },
      /no longer in the tree/,
    ],
    ['anything else', { checkFile: new TypeError('Failed to fetch') }, /Check your connection/],
  ])('says what to do when %s', async (_, failures, words) => {
    const api = addApi()
    if (failures.checkFile) api.checkFile.mockRejectedValue(failures.checkFile)
    if (failures.fetchPerson) api.fetchPerson.mockRejectedValue(failures.fetchPerson)
    if (failures.saveChanges) api.saveChanges.mockRejectedValue(failures.saveChanges)
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'))
    press('Add 1 file')
    expect((await screen.findByRole('alert')).textContent).toMatch(words)
  })
  it('says when someone linked already has as many as they can', async () => {
    const media = Array.from({ length: 500 }, () => crypto.randomUUID())
    const api = addApi({
      fetchPerson: (_token, _tree, personId) =>
        Promise.resolve<Person>({ id: personId, sex: 'unknown', names: [], media, version: 1 }),
    })
    renderApp(ADD_PAGE, api)
    await choose(photo('a.jpg'))
    press('Add 1 file')
    expect((await screen.findByRole('alert')).textContent).toMatch(/already has 500/)
    expect(api.saveChanges).not.toHaveBeenCalled()
  })
})

describe('leaving while files are being added', () => {
  const leave = { name: 'Leave while files are being added?' }

  it('asks first', async () => {
    const { history } = renderApp(ADD_PAGE, addApi({ uploadToStorage: () => pending() }))
    await choose(photo('a.jpg'))
    press('Add 1 file')
    await screen.findByRole('progressbar')
    act(() => {
      history.push(PAGE)
    })
    const dialog = within(await screen.findByRole('dialog', leave))
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', leave)).toBeNull()
    })
    expect(screen.getByRole('heading', { level: 1, name: HEADING })).toBeDefined()

    const closing = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(closing)
    expect(closing.defaultPrevented).toBe(true)

    act(() => {
      history.push(PAGE)
    })
    fireEvent.click(
      within(await screen.findByRole('dialog', leave)).getByRole('button', { name: 'Leave' }),
    )
    expect(await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })).toBeDefined()
  })

  it("doesn't ask before anything is sent", async () => {
    const { history } = renderApp(ADD_PAGE, addApi())
    await choose(photo('a.jpg'))
    act(() => {
      history.push(PAGE)
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Ivy Larkspur' })).toBeDefined()
    expect(screen.queryByRole('dialog', leave)).toBeNull()
  })
})
