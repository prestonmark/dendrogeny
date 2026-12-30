import { describe, expect, it } from 'vitest'
import {
  displayNameProblem,
  displayNameSchema,
  MAX_DISPLAY_NAME_LENGTH,
  setDisplayNameRequestSchema,
} from './display-name.ts'
import { meSchema } from './me.ts'

// The name the site shows for someone (#171), set on Your account. Only they see it for now;
// the header's profile button shows its initials (#172).

const parse = (name: unknown) => setDisplayNameRequestSchema.safeParse({ name })

describe('setDisplayNameRequestSchema', () => {
  it('is up to 80 characters', () => {
    expect(MAX_DISPLAY_NAME_LENGTH).toBe(80)
    const longest = 'a'.repeat(80)
    expect(parse(longest).data).toEqual({ name: longest })
    expect(parse('a'.repeat(81)).success).toBe(false)
  })

  it('trims space from both ends before counting', () => {
    expect(parse('  Rowan Quince  ').data).toEqual({ name: 'Rowan Quince' })
    expect(parse(` ${'a'.repeat(80)} `).data).toEqual({ name: 'a'.repeat(80) })
  })

  it('keeps the name as typed otherwise: case, accents and inner spaces', () => {
    expect(parse('Zoë  van der Berg').data).toEqual({ name: 'Zoë  van der Berg' })
  })

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
  ])('clears the name when it is %s', (_case, name) => {
    expect(parse(name).data).toEqual({ name: null })
  })

  it('refuses line breaks, tabs and other control characters', () => {
    expect(parse('Rowan\nQuince').success).toBe(false)
    expect(parse('Rowan\tQuince').success).toBe(false)
    expect(parse('Rowan\u0000').success).toBe(false)
  })

  it.each([
    ['no name', {}],
    ['null', { name: null }],
    ['a number', { name: 7 }],
    ['anything else', { name: 'Rowan', userId: 'someone' }],
  ])('refuses %s', (_case, body) => {
    expect(setDisplayNameRequestSchema.safeParse(body).success).toBe(false)
  })
})

describe('displayNameProblem', () => {
  it('finds nothing wrong with a name, or with nothing, which clears it', () => {
    expect(displayNameProblem('Rowan Quince')).toBeUndefined()
    expect(displayNameProblem('   ')).toBeUndefined()
  })

  it('says when it is too long, once trimmed', () => {
    expect(displayNameProblem(` ${'a'.repeat(80)} `)).toBeUndefined()
    expect(displayNameProblem('a'.repeat(81))).toBe('too_long')
  })

  it('says when it holds a control character', () => {
    expect(displayNameProblem('Rowan\nQuince')).toBe('control_character')
  })
})

describe('displayNameSchema, the answer', () => {
  it('is the name as stored, or null once cleared', () => {
    expect(displayNameSchema.parse({ name: 'Rowan Quince' })).toEqual({ name: 'Rowan Quince' })
    expect(displayNameSchema.parse({ name: null })).toEqual({ name: null })
  })
})

describe('meSchema with a name', () => {
  it('carries the name when set, and leaves it out otherwise', () => {
    const me = { userId: 'user-1', trees: [], name: 'Rowan Quince' }
    expect(meSchema.parse(me)).toEqual(me)
    expect(meSchema.parse({ userId: 'user-1', trees: [] })).not.toHaveProperty('name')
  })

  it('refuses an empty or overlong name', () => {
    expect(meSchema.safeParse({ userId: 'user-1', trees: [], name: '' }).success).toBe(false)
    const long = 'a'.repeat(81)
    expect(meSchema.safeParse({ userId: 'user-1', trees: [], name: long }).success).toBe(false)
  })
})
