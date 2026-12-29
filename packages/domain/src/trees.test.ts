import { describe, expect, it } from 'vitest'
import {
  MAX_OWNED_TREES,
  MAX_TREE_NAME_LENGTH,
  createTreeRequestSchema,
  deleteTreeRequestSchema,
  renamedTreeSchema,
  renameTreeRequestSchema,
  treeNameProblem,
} from './trees.ts'

// Creating and deleting trees (#109).

describe('createTreeRequestSchema', () => {
  it('takes a name, trimmed', () => {
    expect(createTreeRequestSchema.parse({ name: '  Scenario: two marriages ' })).toEqual({
      name: 'Scenario: two marriages',
    })
  })

  it('refuses an empty or blank name', () => {
    expect(createTreeRequestSchema.safeParse({ name: '' }).success).toBe(false)
    expect(createTreeRequestSchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(createTreeRequestSchema.safeParse({}).success).toBe(false)
  })

  it('allows names up to 100 characters, once trimmed', () => {
    expect(MAX_TREE_NAME_LENGTH).toBe(100)
    const longest = 'x'.repeat(MAX_TREE_NAME_LENGTH)
    expect(createTreeRequestSchema.safeParse({ name: ` ${longest} ` }).success).toBe(true)
    expect(createTreeRequestSchema.safeParse({ name: `${longest}x` }).success).toBe(false)
  })

  it('refuses anything else in the request', () => {
    expect(createTreeRequestSchema.safeParse({ name: 'Tree', ownerId: 'someone' }).success).toBe(
      false,
    )
  })
})

describe('deleteTreeRequestSchema', () => {
  it("takes the tree's name as typed, untrimmed, to confirm", () => {
    expect(deleteTreeRequestSchema.parse({ confirm: ' Ash Family ' })).toEqual({
      confirm: ' Ash Family ',
    })
    expect(deleteTreeRequestSchema.safeParse({}).success).toBe(false)
    expect(deleteTreeRequestSchema.safeParse({ confirm: 'Ash', extra: true }).success).toBe(false)
  })
})

describe('MAX_OWNED_TREES', () => {
  it('is 20', () => {
    expect(MAX_OWNED_TREES).toBe(20)
  })
})

describe('renaming a tree (#120)', () => {
  it("takes a name by the same rules as a new tree's", () => {
    expect(renameTreeRequestSchema).toBe(createTreeRequestSchema)
  })

  it('answers with the tree and its new name', () => {
    expect(renamedTreeSchema.parse({ treeId: 't1', name: 'Quince family' })).toEqual({
      treeId: 't1',
      name: 'Quince family',
    })
    expect(renamedTreeSchema.safeParse({ treeId: '', name: 'Quince family' }).success).toBe(false)
  })
})

// A tree's name goes into invitation emails from the site's address, so it can't carry a web
// address someone could be sent to (#144, from the security review #128).
describe('tree names with web addresses (#144)', () => {
  it.each([
    ['a link', 'https://smith-family.example'],
    ['any scheme', 'Smith tree ftp://files.example'],
    ['www.', 'Verify at www.example'],
    ['www. in capitals', 'WWW.EXAMPLE family'],
    ['a domain', 'Visit example.com'],
    ['a domain with more parts', 'The example.co.uk line'],
    ['a domain with hyphens and digits', 'smith-family2.example tree'],
    ['an email address', 'Ask smith@example.org'],
    ['a domain in capitals', 'EXAMPLE.COM'],
    ['wide dots', 'Visit example\uff0ecom'],
    ['an invisible character inside', 'Visit example.c\u200bom'],
  ])('refuses %s', (_case, name) => {
    expect(createTreeRequestSchema.safeParse({ name }).success).toBe(false)
    expect(treeNameProblem(name)).toBe('web_address')
  })

  it.each([
    ['an ordinary name', 'Smith family'],
    ['an abbreviation followed by a space', "St. John's line"],
    ['initials', 'J. R. Quince line'],
    ['an apostrophe and a dash', "O'Neil–Ng"],
    ['digits', '1920s branch'],
    ['a version number', 'Draft v2.0'],
    ['a colon', 'Scenario: two marriages'],
    ['an ampersand', 'Smith & Jones'],
    ['a full stop at the end', 'The Quince family.'],
  ])('allows %s', (_case, name) => {
    expect(createTreeRequestSchema.safeParse({ name }).success).toBe(true)
    expect(treeNameProblem(name)).toBeUndefined()
  })

  it('names the first problem, for the forms to explain', () => {
    expect(treeNameProblem('')).toBe('empty')
    expect(treeNameProblem('   ')).toBe('empty')
    expect(treeNameProblem('x'.repeat(MAX_TREE_NAME_LENGTH + 1))).toBe('too_long')
    expect(treeNameProblem(`www.${'x'.repeat(MAX_TREE_NAME_LENGTH)}`)).toBe('too_long')
    expect(treeNameProblem('  Smith family  ')).toBeUndefined()
  })
})
