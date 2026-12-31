import { describe, expect, it } from 'vitest'
import { uploadsFromEvent } from '../imports/event.ts'
import { cloneRequestFromEvent } from './event.ts'

// The import function runs clones too (ADR 0014), so it must tell the API's events from S3's.

const TREE = '11111111-1111-4111-8111-111111111111'
const CLONE = '22222222-2222-4222-8222-222222222222'

const UPLOAD = {
  Records: [
    {
      eventSource: 'aws:s3',
      eventName: 'ObjectCreated:Post',
      s3: { object: { key: `imports/${TREE}/${CLONE}`, size: 4096 } },
    },
  ],
}

describe('cloneRequestFromEvent', () => {
  it('reads the new tree and the clone job, the only things the API sends', () => {
    const event = { treeId: TREE, cloneId: CLONE }
    expect(cloneRequestFromEvent(event)).toEqual(event)
  })

  it.each([
    ['nothing', undefined],
    ['an upload from S3', UPLOAD],
    ['a clear', { treeId: TREE, clearId: CLONE }],
    ['no clone ID', { treeId: TREE }],
    ['a clone ID that is not a UUID', { treeId: TREE, cloneId: 'all' }],
    ['an empty tree ID', { treeId: '', cloneId: CLONE }],
    ['anything else as well', { treeId: TREE, cloneId: CLONE, name: 'Test tree' }],
  ])('ignores %s', (_, event) => {
    expect(cloneRequestFromEvent(event)).toBeUndefined()
  })

  it('is never taken for an upload', () => {
    expect(uploadsFromEvent({ treeId: TREE, cloneId: CLONE })).toEqual([])
    expect(uploadsFromEvent(UPLOAD)).toHaveLength(1)
  })
})
