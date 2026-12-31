import { MAX_TREE_NAME_LENGTH, treeNameProblem } from '@dendrogeny/domain'
import { describe, expect, it } from 'vitest'
import { copyName } from './tree-name.ts'

// The name filled in for a clone (#219). Made-up names.

describe('copyName', () => {
  it('is "Copy of" the tree\'s name', () => {
    expect(copyName('Ash Family')).toBe('Copy of Ash Family')
  })

  it('keeps a name that just fits, and cuts a longer one to the longest allowed', () => {
    const fits = 'x'.repeat(MAX_TREE_NAME_LENGTH - 'Copy of '.length)
    expect(copyName(fits)).toBe(`Copy of ${fits}`)
    expect(copyName(`${fits}y`)).toBe(`Copy of ${fits}`)
    expect(copyName('x'.repeat(MAX_TREE_NAME_LENGTH))).toHaveLength(MAX_TREE_NAME_LENGTH)
  })

  it("doesn't end in a space where it's cut", () => {
    const name = `${'x'.repeat(MAX_TREE_NAME_LENGTH - 'Copy of '.length - 1)} family`
    expect(copyName(name)).toBe(`Copy of ${name.slice(0, -' family'.length)}`)
  })

  it('never cuts a character such as an emoji in half', () => {
    const name = `${'x'.repeat(MAX_TREE_NAME_LENGTH - 'Copy of '.length - 1)}🌳`
    expect(copyName(name)).toBe(`Copy of ${name.slice(0, -'🌳'.length)}`)
  })

  it('gives a name the rules accept', () => {
    for (const name of ['Ash Family', 'x'.repeat(MAX_TREE_NAME_LENGTH), '🌳'.repeat(50)]) {
      expect(treeNameProblem(copyName(name))).toBeUndefined()
    }
  })
})
