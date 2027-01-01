import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { parseDate, toTreeGraph, type Family, type Person } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'

// The graph must stay well under the 6 MB a Lambda function can return (#58). Here rather than
// in packages/domain, which has no Node types for compression.

const PEOPLE = 10_000

const date = (text: string) => parseDate(text).date

/** 10,000 made-up people with long names, full life events and main photos, in couples with children. */
const people = Array.from({ length: PEOPLE }, (_, index): Person => ({
  id: randomUUID(),
  sex: index % 2 === 0 ? 'male' : 'female',
  names: [
    {
      type: 'birth',
      given: 'Wilhelmina Josephine',
      surname: `Quillfeather${String(index % 500)}`,
    },
    ...(index % 3 === 0
      ? [{ type: 'married' as const, given: 'Wilhelmina', surname: 'Bramblewick-Ottermere' }]
      : []),
  ],
  events: [
    { type: 'birth', date: date(`ABT ${String(1700 + (index % 300))}`) },
    { type: 'christening', date: date(`12 APR ${String(1700 + (index % 300))}`) },
    { type: 'death', date: date(`BET 1780 AND ${String(1790 + (index % 200))}`) },
    { type: 'burial', date: date('17 SEP 1795') },
    { type: 'residence', date: date('1790') },
  ],
  mainPhoto: { fileId: randomUUID(), size: 30_000, mediaId: randomUUID() },
  notes: ['A note the graph leaves out, however long it is.'.repeat(20)],
  version: 1,
}))

const idAt = (index: number) => people[index % PEOPLE]?.id ?? ''

/** A family for every three people: a couple, their child, and a child from further on. */
const families = Array.from({ length: Math.floor(PEOPLE / 3) }, (_, family): Family => {
  const first = family * 3
  return {
    id: randomUUID(),
    partners: [idAt(first), idAt(first + 1)],
    children: [{ personId: idAt(first + 2) }, { personId: idAt(first + 5) }],
    version: 1,
  }
})

const json = JSON.stringify(toTreeGraph(1, people, families))

describe('the graph of a 10,000-person tree', () => {
  it('stays under the 6 MB a Lambda function can return, even uncompressed', () => {
    // About 4.4 MB: under three-quarters of the limit, for a client that doesn't accept gzip. It
    // was 3.9 MB before everyone had a main photo (#240).
    expect(Buffer.byteLength(json)).toBeLessThan(4_500_000)
  })

  it('compresses to a quarter of the limit, even sent as base64', () => {
    // About 1.3 MB, which is what browsers receive.
    expect(gzipSync(json).toString('base64').length).toBeLessThan(1_500_000)
  })
})
