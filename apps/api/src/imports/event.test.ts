import { describe, expect, it } from 'vitest'
import { uploadsFromEvent } from './event.ts'

const TREE = '11111111-1111-4111-8111-111111111111'
const IMPORT = '22222222-2222-4222-8222-222222222222'
const KEY = `imports/${TREE}/${IMPORT}`

/** One record of an S3 event notification, as S3 sends it (keys URL-encoded). */
function record(key: string, size = 4096, eventName = 'ObjectCreated:Post') {
  return {
    eventSource: 'aws:s3',
    eventName,
    s3: { bucket: { name: 'example-transfers' }, object: { key, size } },
  }
}

describe('uploadsFromEvent', () => {
  it("reads an upload's tree, job, key and size", () => {
    expect(uploadsFromEvent({ Records: [record(KEY, 5000)] })).toEqual([
      { treeId: TREE, importId: IMPORT, key: KEY, size: 5000 },
    ])
  })

  it('reads every upload in an event', () => {
    const other = '33333333-3333-4333-8333-333333333333'
    const uploads = uploadsFromEvent({
      Records: [record(KEY), record(`imports/${TREE}/${other}`)],
    })
    expect(uploads.map((upload) => upload.importId)).toEqual([IMPORT, other])
  })

  it('decodes the key as S3 encodes it', () => {
    const encoded = KEY.replaceAll('-', '%2D')
    expect(uploadsFromEvent({ Records: [record(encoded)] })).toEqual([
      { treeId: TREE, importId: IMPORT, key: KEY, size: 4096 },
    ])
  })

  it.each([
    ['an export', `exports/${TREE}/${IMPORT}.ged`],
    ['a key with a file name', `imports/${TREE}/${IMPORT}/family.ged`],
    ['a key without a job', `imports/${TREE}`],
    ['IDs that are not UUIDs', `imports/${TREE}/not-an-id`],
    ['a key that fails to decode', `imports/${TREE}/%E0%A4%A`],
  ])('ignores %s', (_, key) => {
    expect(uploadsFromEvent({ Records: [record(key)] })).toEqual([])
  })

  it('ignores events other than an object being created', () => {
    expect(uploadsFromEvent({ Records: [record(KEY, 4096, 'ObjectRemoved:Delete')] })).toEqual([])
  })

  it('ignores anything that is not an S3 event, such as a test event', () => {
    expect(uploadsFromEvent({ Event: 's3:TestEvent' })).toEqual([])
    expect(uploadsFromEvent(undefined)).toEqual([])
    expect(uploadsFromEvent({ Records: [{ eventSource: 'aws:sqs' }] })).toEqual([])
  })
})
