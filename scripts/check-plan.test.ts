import { describe, expect, it } from 'vitest'
import { destructiveChanges } from './check-plan.ts'

function plan(...changes: [address: string, actions: string[], mode?: string][]) {
  return {
    format_version: '1.2',
    resource_changes: changes.map(([address, actions, mode = 'managed']) => ({
      address,
      mode,
      change: { actions },
    })),
  }
}

describe('destructiveChanges', () => {
  it('allows a plan with no changes', () => {
    expect(destructiveChanges({ format_version: '1.2' })).toEqual([])
  })

  it('allows creates, updates and no-ops', () => {
    const changes = plan(
      ['aws_s3_bucket.web', ['create']],
      ['aws_lambda_function.api', ['update']],
      ['aws_dynamodb_table.main', ['no-op']],
      ['data.aws_iam_policy_document.web', ['read'], 'data'],
    )
    expect(destructiveChanges(changes)).toEqual([])
  })

  it('reports deletions', () => {
    const changes = plan(['aws_s3_bucket.web', ['delete']], ['aws_lambda_function.api', ['update']])
    expect(destructiveChanges(changes)).toEqual(['aws_s3_bucket.web (delete)'])
  })

  it('reports replacements in either order', () => {
    const changes = plan(
      ['aws_cloudfront_distribution.site', ['delete', 'create']],
      ['aws_cognito_user_pool_domain.this', ['create', 'delete']],
    )
    expect(destructiveChanges(changes)).toEqual([
      'aws_cloudfront_distribution.site (replace)',
      'aws_cognito_user_pool_domain.this (replace)',
    ])
  })

  it('rejects something that is not a Terraform plan', () => {
    expect(() => destructiveChanges({ resource_changes: 'nope' })).toThrow(/plan/)
    expect(() => destructiveChanges(null)).toThrow(/plan/)
  })
})
