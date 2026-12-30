import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { TABLE_DEFINITION } from './table.ts'

/** The keys and indexes of a table, in a shape both Terraform and the SDK input reduce to. */
interface TableShape {
  hashKey: string
  rangeKey: string
  attributes: string[]
  indexes: { name: string; hashKey: string; rangeKey: string; projection: string }[]
}

const terraform = await readFile(
  new URL('../../../../infra/modules/data/main.tf', import.meta.url),
  'utf8',
)

/** The text of one `resource "aws_dynamodb_table" "<name>"` block. */
function resourceBlock(name: string): string {
  const start = terraform.indexOf(`resource "aws_dynamodb_table" "${name}"`)
  if (start < 0) throw new Error(`No aws_dynamodb_table.${name} in the data module`)
  const end = terraform.indexOf('\n}\n', start)
  return terraform.slice(start, end)
}

function match(text: string, pattern: RegExp): string {
  const found = pattern.exec(text)
  if (!found?.[1]) throw new Error(`Not found: ${String(pattern)}`)
  return found[1]
}

function terraformShape(block: string): TableShape {
  const attributes = [...block.matchAll(/attribute\s*\{\s*name\s*=\s*"(\w+)"\s*type\s*=\s*"(\w)"/g)]
    .map(([, name, type]) => `${String(name)}:${String(type)}`)
    .sort()
  const indexes = [...block.matchAll(/global_secondary_index\s*\{([\s\S]*?)\n {2}\}/g)].map(
    ([, body = '']) => {
      const keys = [
        ...body.matchAll(/attribute_name\s*=\s*"(\w+)"\s*key_type\s*=\s*"(HASH|RANGE)"/g),
      ]
      const key = (type: string) => keys.find(([, , keyType]) => keyType === type)?.[1] ?? ''
      return {
        name: match(body, /name\s*=\s*"(\w+)"/),
        hashKey: key('HASH'),
        rangeKey: key('RANGE'),
        projection: match(body, /projection_type\s*=\s*"(\w+)"/),
      }
    },
  )
  return {
    hashKey: match(block, /hash_key\s*=\s*"(\w+)"/),
    rangeKey: match(block, /range_key\s*=\s*"(\w+)"/),
    attributes,
    indexes,
  }
}

function definitionShape(): TableShape {
  const key = (schema: { AttributeName?: string; KeyType?: string }[] = [], type: string) =>
    schema.find((element) => element.KeyType === type)?.AttributeName ?? ''
  return {
    hashKey: key(TABLE_DEFINITION.KeySchema, 'HASH'),
    rangeKey: key(TABLE_DEFINITION.KeySchema, 'RANGE'),
    attributes: (TABLE_DEFINITION.AttributeDefinitions ?? [])
      .map((attribute) => `${String(attribute.AttributeName)}:${String(attribute.AttributeType)}`)
      .sort(),
    indexes: (TABLE_DEFINITION.GlobalSecondaryIndexes ?? []).map((index) => ({
      name: index.IndexName ?? '',
      hashKey: key(index.KeySchema, 'HASH'),
      rangeKey: key(index.KeySchema, 'RANGE'),
      projection: index.Projection?.ProjectionType ?? '',
    })),
  }
}

describe('the table that local servers and integration tests create', () => {
  it('has the same keys and index as the dev and prod tables in Terraform', () => {
    const unprotected = terraformShape(resourceBlock('unprotected'))
    expect(terraformShape(resourceBlock('protected'))).toEqual(unprotected)
    expect(definitionShape()).toEqual(unprotected)
  })

  it('reads a real shape from Terraform, not an empty one', () => {
    expect(terraformShape(resourceBlock('unprotected'))).toEqual({
      hashKey: 'PK',
      rangeKey: 'SK',
      attributes: ['GSI1PK:S', 'GSI1SK:S', 'PK:S', 'SK:S'],
      indexes: [{ name: 'GSI1', hashKey: 'GSI1PK', rangeKey: 'GSI1SK', projection: 'ALL' }],
    })
  })

  it('streams old and new images, as the history function needs, like Terraform (#196)', () => {
    for (const name of ['protected', 'unprotected']) {
      const block = resourceBlock(name)
      expect(match(block, /stream_enabled\s*=\s*(\w+)/)).toBe('true')
      expect(match(block, /stream_view_type\s*=\s*"(\w+)"/)).toBe('NEW_AND_OLD_IMAGES')
    }
    expect(TABLE_DEFINITION.StreamSpecification).toEqual({
      StreamEnabled: true,
      StreamViewType: 'NEW_AND_OLD_IMAGES',
    })
  })

  it('bills on demand, so it needs no capacity settings', () => {
    expect(TABLE_DEFINITION.BillingMode).toBe('PAY_PER_REQUEST')
  })
})
