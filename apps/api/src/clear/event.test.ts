import { describe, expect, it } from 'vitest'
import { clearRequestFromEvent } from './event.ts'

const TREE = '11111111-1111-4111-8111-111111111111'
const CLEAR = '22222222-2222-4222-8222-222222222222'

describe('clearRequestFromEvent', () => {
  it('reads the tree and the clear job, the only things the API sends', () => {
    expect(clearRequestFromEvent({ treeId: TREE, clearId: CLEAR })).toEqual({
      treeId: TREE,
      clearId: CLEAR,
    })
  })

  it.each([
    ['nothing', undefined],
    ['an S3 event', { Records: [{ eventSource: 'aws:s3' }] }],
    ['no clear ID', { treeId: TREE }],
    ['a clear ID that is not a UUID', { treeId: TREE, clearId: 'all' }],
    ['an empty tree ID', { treeId: '', clearId: CLEAR }],
    ['anything else as well', { treeId: TREE, clearId: CLEAR, confirm: 'Test tree' }],
  ])('ignores %s', (_, event) => {
    expect(clearRequestFromEvent(event)).toBeUndefined()
  })
})
