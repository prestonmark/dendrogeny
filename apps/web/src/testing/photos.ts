import {
  parseDate,
  type FileLinksResponse,
  type Media,
  type MediaSummary,
  type Person,
  type Role,
} from '@dendrogeny/domain'
import { ApiError, type Api } from '../api.ts'
import { CHILD, FAMILY, fakeApi, GRAPH, PARENT_A, PARENT_B, TREE } from './fake-api.ts'

// For component tests only: a made-up tree with three photos and a PDF.

const id = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
export const [MILL, FAIR, LETTER, HARVEST] = [id(1), id(2), id(3), id(4)] as const
/** Each file's ID is its record's, starting with 6s. */
export const fileOf = (mediaId: string) => mediaId.replace(/^5+/, '66666666')

const photo = (mediaId: string) =>
  ({
    id: mediaId,
    fileId: fileOf(mediaId),
    format: 'jpeg',
    size: 9,
    width: 300,
    height: 200,
  }) as const

export const RECORDS: Record<string, Media> = {
  [MILL]: {
    ...photo(MILL),
    title: 'Outside the mill',
    date: parseDate('ABT 1890').date,
    place: { name: 'Little Fenwick' },
    notes: ['By the wheel.'],
    version: 3,
  },
  [FAIR]: { ...photo(FAIR), version: 1 },
  [HARVEST]: { ...photo(HARVEST), title: 'Harvest', version: 1 },
  [LETTER]: {
    id: LETTER,
    fileId: fileOf(LETTER),
    format: 'pdf',
    size: 2_400_000,
    title: 'Letter from the mill',
    version: 1,
  },
}

/** Ivy has them all, with the PDF second. Rowan is in the first too. */
export const PEOPLE: Record<string, Person> = {
  [PARENT_A]: {
    id: PARENT_A,
    sex: 'female',
    names: [{ given: 'Ivy', surname: 'Larkspur' }],
    media: [MILL, LETTER, FAIR, HARVEST],
    version: 1,
  },
  [PARENT_B]: {
    id: PARENT_B,
    sex: 'male',
    names: [{ given: 'Rowan', surname: 'Larkspur' }],
    media: [MILL],
    version: 1,
  },
  [CHILD]: { id: CHILD, sex: 'unknown', names: [{ given: 'Wren' }], version: 1 },
}

const gone = () => Promise.reject(new ApiError(404, 'gone'))

/** Ivy's main photo (#240), cropped from the one of the mill. */
export const MAIN = { fileId: id(800), size: 30_000, mediaId: MILL }

/** The same tree, where Ivy has a main photo. */
export function withMainPhoto(role: Role = 'viewer', overrides: Partial<Api> = {}) {
  const ivy = PEOPLE[PARENT_A]
  return photosApi(role, {
    fetchGraph: () =>
      Promise.resolve({
        ...GRAPH,
        people: GRAPH.people.map((person) =>
          person.id === PARENT_A ? { ...person, mainPhoto: MAIN.fileId } : person,
        ),
      }),
    fetchPerson: (_token, _tree, personId) => {
      const person = personId === PARENT_A && ivy ? { ...ivy, mainPhoto: MAIN } : PEOPLE[personId]
      return person ? Promise.resolve(person) : gone()
    },
    fetchMedia: async () => {
      const list = await photosApi().fetchMedia('', TREE)
      return {
        ...list,
        media: list.media.map((each) =>
          each.id === MILL ? { ...each, mainPhotoOf: [PARENT_A] } : each,
        ),
      }
    },
    ...overrides,
  })
}

export function photosApi(role: Role = 'viewer', overrides: Partial<Api> = {}) {
  const media = Object.values(RECORDS).map(
    ({ id, fileId, format, size, width, height, title, date, place }): MediaSummary => ({
      id,
      fileId,
      format,
      size,
      ...(width !== undefined && { width }),
      ...(height !== undefined && { height }),
      ...(title !== undefined && { title }),
      ...(date && { date }),
      ...(place && { place: place.name }),
      people: Object.values(PEOPLE).flatMap((person) =>
        person.media?.includes(id) ? [person.id] : [],
      ),
    }),
  )
  return fakeApi({
    fetchMe: () =>
      Promise.resolve({
        userId: 'user-1',
        trees: [{ treeId: TREE, name: 'Larkspur Family', role }],
      }),
    fetchGraph: () => Promise.resolve(GRAPH),
    fetchPerson: (_token, _tree, personId) => {
      const person = PEOPLE[personId]
      return person ? Promise.resolve(person) : gone()
    },
    fetchFamily: (_token, _tree, familyId) =>
      Promise.resolve({ id: familyId, partners: [PARENT_A, PARENT_B], children: [], version: 1 }),
    fetchSources: () => Promise.resolve({ sources: [] }),
    fetchMedia: () => Promise.resolve({ treeVersion: GRAPH.treeVersion, media }),
    fetchMediaRecord: (_token, _tree, mediaId) => {
      const record = RECORDS[mediaId]
      return record ? Promise.resolve(record) : gone()
    },
    fetchFileLinks: (_token, _tree, files) =>
      Promise.resolve<FileLinksResponse>({
        links: files.map(({ fileId, version }) => ({
          fileId,
          version,
          url: `https://media.example.com/${fileId}/${version}`,
        })),
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      }),
    saveChanges: () => Promise.resolve({ treeVersion: 8, entryId: id(900), records: [] }),
    ...overrides,
  })
}
export const ENTRY = id(900)

/** A source of the tree, which Ivy's record cites. */
export const REGISTER = id(700)

const added = (day: number) => `2026-12-0${String(day)}T10:00:00.000Z`
const summary = (mediaId: string, links: Partial<MediaSummary>): MediaSummary => {
  const { id, fileId, format, size, width, height, title, date, place } = RECORDS[mediaId] ?? fail()
  return {
    id,
    fileId,
    format,
    size,
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    ...(title !== undefined && { title }),
    ...(date && { date }),
    ...(place && { place: place.name }),
    ...links,
  }
}
const fail = (): never => {
  throw new Error('No such photo')
}

/**
 * The same files linked in other ways (#242): the mill to Ivy, the fair to her and Rowan's
 * family, the letter to a source she cites, and the harvest to nothing. Each was added a day
 * after the one before, in that order.
 */
export const LINKED: readonly MediaSummary[] = [
  summary(MILL, { people: [PARENT_A], addedAt: added(1) }),
  summary(FAIR, { families: [FAMILY], addedAt: added(2) }),
  summary(LETTER, { sources: [REGISTER], addedAt: added(3) }),
  summary(HARVEST, { date: parseDate('1850').date, addedAt: added(4) }),
]

export function linkedApi(role: Role = 'viewer', overrides: Partial<Api> = {}) {
  const people: Record<string, Person> = {
    ...PEOPLE,
    [PARENT_A]: {
      id: PARENT_A,
      sex: 'female',
      names: [{ given: 'Ivy', surname: 'Larkspur' }],
      media: [MILL],
      citations: [{ sourceId: REGISTER, page: 'Page 4' }],
      version: 1,
    },
    [PARENT_B]: {
      id: PARENT_B,
      sex: 'male',
      names: [{ given: 'Rowan', surname: 'Larkspur' }],
      version: 1,
    },
  }
  return photosApi(role, {
    fetchPerson: (_token, _tree, personId) => {
      const person = people[personId]
      return person ? Promise.resolve(person) : gone()
    },
    fetchFamily: (_token, _tree, familyId) =>
      Promise.resolve({
        id: familyId,
        partners: [PARENT_A, PARENT_B],
        children: [{ personId: CHILD }],
        media: [FAIR],
        version: 2,
      }),
    fetchSource: () =>
      Promise.resolve({ id: REGISTER, title: 'Mill register', media: [LETTER], version: 3 }),
    fetchSources: () => Promise.resolve({ sources: [{ id: REGISTER, title: 'Mill register' }] }),
    fetchMedia: () => Promise.resolve({ treeVersion: GRAPH.treeVersion, media: [...LINKED] }),
    ...overrides,
  })
}
