import {
  FILE_VERSIONS,
  checkFile,
  formatDate,
  isHeic,
  readPhotoParts,
  readHeicDetails,
  readPhotoDetails,
} from '@dendrogeny/domain'
import { createApi } from '../api.ts'
import { FILE_ACCEPT, prepareFile, type PreparedFile } from '../photos/prepare.ts'
import { uploadFile } from '../photos/upload.ts'
import { PREPARE_PROBLEM_WORDS } from '../photos/words.ts'
import { createTestAuthClient, createTestFetch } from './e2e-sign-in.ts'

/**
 * TEST ONLY. A page for trying photos (#237), in the end-to-end build alone: it shows what the
 * browser gave, and what's made of it to upload. `pnpm photos:try` serves it to a real phone,
 * where nothing leaves the phone. With `?tree=`, as in e2e/photos.spec.ts, it can also upload to
 * the local API, as the test's user.
 */

const treeId = new URLSearchParams(location.search).get('tree')

function element<K extends keyof HTMLElementTagNameMap>(name: K, text = '') {
  const made = document.createElement(name)
  made.textContent = text
  return made
}

function find<T extends Element>(selector: string, type: new () => T): T {
  const found = document.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`Missing ${selector}`)
  return found
}

const megabytes = (size: number) =>
  size < 100_000 ? `${String(size)} bytes` : `${(size / 1_000_000).toFixed(1)} MB`

/** What the browser gave the page, before anything is left out. */
function given(bytes: Uint8Array): string {
  if (isHeic(bytes)) return `HEIC, taken ${readHeicDetails(bytes).taken ?? 'unknown'}`
  const checked = checkFile(bytes)
  const parts = readPhotoParts(bytes)
  if (!parts) return checked.ok ? 'PDF' : 'something else'
  const { orientation, taken } = parts.details
    ? readPhotoDetails(parts.details)
    : { orientation: 1, taken: undefined }
  const hidden = parts.hidden ? 'hidden details to remove' : 'no hidden details'
  return `${parts.format.toUpperCase()}, ${hidden}, way up ${String(orientation)}, taken ${taken ?? 'unknown'}`
}

function show(result: HTMLElement, prepared: PreparedFile) {
  const { format, versions } = prepared
  if (prepared.format !== 'pdf') {
    const { width, height, date } = prepared
    const day = date ? formatDate(date) : 'none'
    const size = `${String(width)} × ${String(height)}`
    result.append(element('p', `Made: ${format.toUpperCase()}, ${size}, date ${day}`))
  }
  const links = element('p')
  for (const version of FILE_VERSIONS) {
    const blob = versions[version]
    if (!blob) continue
    const link = element('a', `${version} (${megabytes(blob.size)})`)
    link.href = URL.createObjectURL(blob)
    link.target = '_blank'
    link.dataset.version = version
    links.append(link, ' ')
  }
  result.append(links)
  if (versions.small) {
    const picture = element('img')
    picture.src = URL.createObjectURL(versions.small)
    picture.alt = 'The small version'
    result.append(picture)
  }
  if (treeId !== null) result.append(uploadButton(result, treeId, prepared))
}

function uploadButton(result: HTMLElement, tree: string, prepared: PreparedFile) {
  const button = element('button', 'Upload')
  button.addEventListener('click', () => {
    void (async () => {
      const user = await createTestAuthClient(sessionStorage).getUser()
      const api = createApi(createTestFetch())
      const { fileId } = await uploadFile(api, user?.accessToken ?? '', tree, prepared)
      const done = element('p', 'Uploaded')
      done.dataset.fileId = fileId
      result.append(done)
    })().catch((error: unknown) => {
      result.append(element('p', error instanceof Error ? error.message : 'Not uploaded'))
    })
  })
  return button
}

async function tryFile(file: File, results: HTMLElement) {
  const result = element('li')
  result.append(element('h2', file.name))
  results.append(result)
  const bytes = new Uint8Array(await file.arrayBuffer())
  result.append(element('p', `Given: ${given(bytes)}, ${megabytes(file.size)}`))
  const from = performance.now()
  const prepared = await prepareFile(file)
  const seconds = ((performance.now() - from) / 1000).toFixed(1)
  if (prepared.ok) show(result, prepared)
  else result.append(element('p', PREPARE_PROBLEM_WORDS[prepared.reason]))
  result.append(element('p', `Took ${seconds} s`))
  result.setAttribute('data-photo-check', 'done')
}

const input = find('#files', HTMLInputElement)
const results = find('#results', HTMLUListElement)
input.accept = FILE_ACCEPT
find('#where', HTMLParagraphElement).textContent =
  treeId === null
    ? 'Nothing you choose leaves this device.'
    : 'Uploads go to the local test server.'

input.addEventListener('change', () => {
  void (async () => {
    // One at a time, as each takes a lot of memory.
    for (const file of input.files ?? []) await tryFile(file, results)
  })().catch((error: unknown) => {
    results.append(element('li', error instanceof Error ? error.message : 'Failed'))
  })
})
