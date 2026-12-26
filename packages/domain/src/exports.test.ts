import { describe, expect, it } from 'vitest'
import { exportResponseSchema } from './exports.ts'

const ID = '00000000-0000-4000-8000-000000000001'

describe('exportResponseSchema', () => {
  it('accepts an export ID, a download link, the file name and the expiry', () => {
    const response = {
      exportId: ID,
      url: 'https://example-transfers.s3.us-east-2.amazonaws.com/exports/tree/x.ged?X-Amz-Expires=900',
      fileName: 'Test tree 2026-12-26.ged',
      expiresAt: '2026-12-26T10:15:00.000Z',
    }
    expect(exportResponseSchema.parse(response)).toEqual(response)
  })

  it('refuses a link that is not a URL, or a missing file name', () => {
    const response = { exportId: ID, url: 'nowhere', expiresAt: '2026-12-26T10:15:00.000Z' }
    const result = exportResponseSchema.safeParse(response)
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['url'], ['fileName']])
  })
})
