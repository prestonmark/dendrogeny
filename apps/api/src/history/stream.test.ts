import { readFileSync } from 'node:fs'
import { RECORD_TYPES } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { readStreamRecord, type StreamRecord } from './stream.ts'

// Turning a DynamoDB stream record, as Lambda delivers it, into the copy it calls for (ADR
// 0014, #196). Made-up records only (CLAUDE.md).

const TREE = '11111111-1111-4111-8111-111111111111'
const PERSON = '22222222-2222-4222-8222-222222222222'
const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
const EARLIER = '0190a1b2-c3d0-7e5f-8a6b-7c8d9e0f1a2b'
const AT = 1_798_000_000

const ADA = JSON.stringify({ sex: 'female', names: [{ given: 'Ada' }] })
const ADA_BROWN = JSON.stringify({ sex: 'female', names: [{ given: 'Ada', surname: 'Brown' }] })

/** A person's item, in DynamoDB's JSON as the stream gives it. */
function image(version: number, data: string, changeId?: string, sk = `PERSON#${PERSON}`) {
  return {
    PK: { S: `TREE#${TREE}` },
    SK: { S: sk },
    type: { S: 'person' },
    id: { S: PERSON },
    version: { N: String(version) },
    data: { S: data },
    createdAt: { S: '2026-12-30T10:00:00.000Z' },
    updatedAt: { S: '2026-12-30T10:00:00.000Z' },
    ...(changeId !== undefined && { changeId: { S: changeId } }),
  }
}

function record(
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE',
  images: { old?: ReturnType<typeof image>; new?: ReturnType<typeof image> },
  sk = `PERSON#${PERSON}`,
): StreamRecord {
  return {
    eventID: 'event-1',
    eventName,
    dynamodb: {
      ApproximateCreationDateTime: AT,
      Keys: { PK: { S: `TREE#${TREE}` }, SK: { S: sk } },
      SequenceNumber: '000000000000000000001',
      ...(images.old && { OldImage: images.old }),
      ...(images.new && { NewImage: images.new }),
    },
  }
}

describe('readStreamRecord', () => {
  it('reads a record created by an entry as a copy after, with none before', () => {
    expect(readStreamRecord(record('INSERT', { new: image(1, ADA, ENTRY) }))).toEqual({
      kind: 'edit',
      treeId: TREE,
      type: 'person',
      id: PERSON,
      entryId: ENTRY,
      sequence: '000000000000000000001',
      after: { version: 1, data: ADA },
    })
  })

  it('reads a record updated by an entry as copies before and after', () => {
    const updated = record('MODIFY', {
      old: image(1, ADA, EARLIER),
      new: image(2, ADA_BROWN, ENTRY),
    })
    expect(readStreamRecord(updated)).toMatchObject({
      kind: 'edit',
      entryId: ENTRY,
      before: { version: 1, data: ADA },
      after: { version: 2, data: ADA_BROWN },
    })
  })

  it('reads an update of a record from before history began, which carries no entry ID', () => {
    const updated = record('MODIFY', { old: image(4, ADA), new: image(5, ADA_BROWN, ENTRY) })
    expect(readStreamRecord(updated)).toMatchObject({
      kind: 'edit',
      before: { version: 4, data: ADA },
      after: { version: 5, data: ADA_BROWN },
    })
  })

  it('reads a deletion as a copy before, with its version and time, to find its entry by', () => {
    expect(readStreamRecord(record('REMOVE', { old: image(3, ADA, EARLIER) }))).toEqual({
      kind: 'delete',
      treeId: TREE,
      type: 'person',
      id: PERSON,
      sequence: '000000000000000000001',
      at: new Date(AT * 1000),
      before: { version: 3, data: ADA },
    })
  })

  it('reads families, sources and media as people', () => {
    for (const [type, prefix] of [
      ['family', 'FAMILY#'],
      ['source', 'SOURCE#'],
      ['media', 'MEDIA#'],
    ] as const) {
      const sk = `${prefix}${PERSON}`
      const item = { ...image(1, '{}', ENTRY, sk), type: { S: type } }
      expect(readStreamRecord(record('INSERT', { new: item }, sk))).toMatchObject({
        kind: 'edit',
        type,
      })
    }
  })

  it('skips writes without an entry ID: imports, and edits made without one', () => {
    expect(readStreamRecord(record('INSERT', { new: image(1, ADA) }))).toEqual({
      kind: 'skip',
      reason: 'unmarked',
    })
    const unmarked = record('MODIFY', { old: image(1, ADA, EARLIER), new: image(2, ADA_BROWN) })
    expect(readStreamRecord(unmarked)).toEqual({ kind: 'skip', reason: 'unmarked' })
  })

  it('skips a change that keeps the entry ID it had, which no entry made', () => {
    const same = record('MODIFY', { old: image(1, ADA, ENTRY), new: image(2, ADA_BROWN, ENTRY) })
    expect(readStreamRecord(same)).toEqual({ kind: 'skip', reason: 'unmarked' })
  })

  it('skips items that are not people, families or sources', () => {
    for (const sk of ['META', `MEMBER#${PERSON}`, `RAW#0001`, `IMPORT#${PERSON}`, `CLEAR#x`]) {
      const item = image(1, ADA, ENTRY, sk)
      expect(readStreamRecord(record('INSERT', { new: item }, sk))).toEqual({
        kind: 'skip',
        reason: 'not_record',
      })
    }
    const history = record('INSERT', { new: image(1, ADA, ENTRY) })
    history.dynamodb.Keys = { PK: { S: `HIST#${TREE}` }, SK: { S: `ENTRY#${ENTRY}` } }
    expect(readStreamRecord(history)).toEqual({ kind: 'skip', reason: 'not_record' })
  })

  it('skips, as invalid, a record it cannot read', () => {
    const noSequence = record('INSERT', { new: image(1, ADA, ENTRY) })
    delete (noSequence.dynamodb as { SequenceNumber?: string }).SequenceNumber
    const noImage = record('MODIFY', { old: image(1, ADA, EARLIER) })
    const badVersion = record('INSERT', {
      new: {
        ...image(1, ADA, ENTRY),
        version: { S: 'x' } as unknown as { N: string },
      },
    })
    for (const unreadable of [noSequence, noImage, badVersion, { eventName: 'INSERT' }]) {
      expect(readStreamRecord(unreadable)).toEqual({ kind: 'skip', reason: 'invalid' })
    }
  })
})

describe("Lambda's filter on the stream (infra/modules/history)", () => {
  it('lets through each type of record, or its history would never be saved', () => {
    const file = new URL('../../../../infra/modules/history/main.tf', import.meta.url)
    const keys = /record_keys = \{([\s\S]*?)\n {2}\}/.exec(readFileSync(file, 'utf8'))?.[1] ?? ''
    const prefixes = [...keys.matchAll(/prefix = "([A-Z]+#)"/g)].map((match) => match[1])
    expect(prefixes).toHaveLength(RECORD_TYPES.length)
    for (const prefix of prefixes) {
      const sk = `${prefix ?? ''}${PERSON}`
      const removed = record('REMOVE', { old: image(1, ADA, ENTRY, sk) }, sk)
      expect(readStreamRecord(removed).kind).toBe('delete')
    }
  })
})
