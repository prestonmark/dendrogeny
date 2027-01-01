import { describe, expect, it } from 'vitest'
import { parseDate } from './dates.ts'
import { mediaListSchema, toMediaList } from './media-list.ts'
import type { Family, Media, Person, Source } from './records.ts'

// The compact list `GET /media` sends (ADR 0015, #233). Made-up records and IDs only.

const id = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`
const [PHOTO, PDF, UNUSED] = [id(1), id(2), id(3)]
const date = parseDate('ABT 1890').date

const photo: Media = {
  id: PHOTO,
  fileId: id(11),
  format: 'jpeg',
  size: 4_200_000,
  width: 4032,
  height: 3024,
  title: 'Harvest',
  date,
  place: { name: 'Little Mossbury', latitude: 45.1, longitude: -12.3 },
  notes: ['A long story.'],
  version: 3,
}
const pdf: Media = { id: PDF, fileId: id(12), format: 'pdf', size: 90_000, version: 1 }
const unused: Media = { id: UNUSED, fileId: id(13), format: 'pdf', size: 80_000, version: 1 }

const person = (n: number, media?: string[]): Person => ({
  id: id(n),
  sex: 'unknown',
  names: [],
  ...(media && { media }),
  version: 1,
})
const family: Family = { id: id(30), partners: [], children: [], media: [PHOTO], version: 1 }
const source: Source = { id: id(40), title: 'Will of a miller', media: [PDF], version: 1 }

describe('toMediaList', () => {
  const list = toMediaList(7, [photo, pdf, unused], {
    people: [person(20, [PDF, PHOTO]), person(21, [PHOTO]), person(22)],
    families: [family],
    sources: [source],
  })

  it('gives each photo and document with what it is linked to, at the tree version', () => {
    expect(list).toEqual({
      treeVersion: 7,
      media: [
        {
          id: PHOTO,
          fileId: id(11),
          format: 'jpeg',
          size: 4_200_000,
          width: 4032,
          height: 3024,
          title: 'Harvest',
          date,
          place: 'Little Mossbury',
          people: [id(20), id(21)],
          families: [id(30)],
        },
        {
          id: PDF,
          fileId: id(12),
          format: 'pdf',
          size: 90_000,
          people: [id(20)],
          sources: [id(40)],
        },
        { id: UNUSED, fileId: id(13), format: 'pdf', size: 80_000 },
      ],
    })
  })

  it('leaves notes to the full record', () => {
    expect(JSON.stringify(list)).not.toContain('A long story')
  })

  it('is what the schema reads', () => {
    expect(mediaListSchema.parse(list)).toEqual(list)
  })

  it('leaves out a link to media the tree no longer has', () => {
    const { media } = toMediaList(1, [pdf], {
      people: [person(20, [PHOTO, PDF])],
      families: [],
      sources: [],
    })
    expect(media.map((item) => item.id)).toEqual([PDF])
  })
})

it('says when each was added, if that is known, to sort by (#242)', () => {
  const addedAt = new Map([[PHOTO, '2026-12-30T10:00:00.000Z']])
  const none = { people: [], families: [], sources: [] }
  const list = toMediaList(1, [photo, pdf], none, addedAt)
  expect(list.media.map((item) => item.addedAt)).toEqual(['2026-12-30T10:00:00.000Z', undefined])
  expect(mediaListSchema.parse(list)).toEqual(list)
})

it('says whose main photo came from a photo, still linked to it or not (#240)', () => {
  const main = { fileId: id(50), size: 30_000, mediaId: PHOTO }
  const list = toMediaList(1, [photo, pdf], {
    people: [
      { ...person(20, [PHOTO]), mainPhoto: main },
      { ...person(21), mainPhoto: main },
    ],
    families: [],
    sources: [],
  })
  expect(list.media[0]?.mainPhotoOf).toEqual([id(20), id(21)])
  expect(list.media[1]).not.toHaveProperty('mainPhotoOf')
  expect(mediaListSchema.parse(list)).toEqual(list)
})
