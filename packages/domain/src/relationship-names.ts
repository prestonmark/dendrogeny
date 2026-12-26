import type { GraphPerson } from './graph.ts'

/** Words for relationships, in English. */

type Sex = GraphPerson['sex']

/**
 * A word's female, male and neutral forms. With no neutral form, the person's sex unknown
 * gives both, as in "aunt or uncle".
 */
export type Forms = readonly [female: string, male: string, neutral?: string]

export const PARTNER: Forms = ['wife', 'husband', 'partner']
export const STEP_PARENT: Forms = ['stepmother', 'stepfather', 'step-parent']
export const STEP_CHILD: Forms = ['stepdaughter', 'stepson', 'stepchild']
export const STEP_SIBLING: Forms = ['stepsister', 'stepbrother', 'step-sibling']
export const FOSTER_PARENT: Forms = ['foster mother', 'foster father', 'foster parent']
export const FOSTER_CHILD: Forms = ['foster daughter', 'foster son', 'foster child']
export const FOSTER_SIBLING: Forms = ['foster sister', 'foster brother', 'foster sibling']
export const PARENT_IN_LAW: Forms = ['mother-in-law', 'father-in-law', 'parent-in-law']
export const CHILD_IN_LAW: Forms = ['daughter-in-law', 'son-in-law', 'child-in-law']
export const SIBLING_IN_LAW: Forms = ['sister-in-law', 'brother-in-law', 'sibling-in-law']

const PARENT: Forms = ['mother', 'father', 'parent']
const GRANDPARENT: Forms = ['grandmother', 'grandfather', 'grandparent']
const CHILD: Forms = ['daughter', 'son', 'child']
const GRANDCHILD: Forms = ['granddaughter', 'grandson', 'grandchild']
const SIBLING: Forms = ['sister', 'brother', 'sibling']
const AUNT: Forms = ['aunt', 'uncle']
const NIECE: Forms = ['niece', 'nephew']

const ORDINAL_WORDS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
]
const TIMES = ['once', 'twice', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

export function word(forms: Forms, sex: Sex, decorate = (plain: string) => plain): string {
  const [female, male, neutral] = forms
  if (sex === 'female') return decorate(female)
  if (sex === 'male') return decorate(male)
  return neutral === undefined ? `${decorate(female)} or ${decorate(male)}` : decorate(neutral)
}

export interface BloodLine {
  /** Generations from a up to the common ancestors. */
  up: number
  /** Generations from the common ancestors down to b. */
  down: number
  /** Only one common ancestor, on a line that isn't direct. */
  half: boolean
  /** An adoption on either side. */
  adoptive: boolean
}

/** What b is to a, for a line of descent and b's sex. */
export function bloodName({ up, down, half, adoptive }: BloodLine, sex: Sex): string {
  const marker = adoptive ? (up === 0 ? 'adopted ' : 'adoptive ') : ''
  const halfOf = half && !adoptive

  if (down === 0 || up === 0) {
    const generations = up + down
    const [near, far] = down === 0 ? [PARENT, GRANDPARENT] : [CHILD, GRANDCHILD]
    const prefix = generations > 2 ? greats(generations - 2) : ''
    return word(generations === 1 ? near : far, sex, (plain) => `${marker}${prefix}${plain}`)
  }

  if (up === 1 || down === 1) {
    const [forms, prefix] =
      up === 1 && down === 1
        ? [SIBLING, '']
        : down === 1
          ? [AUNT, greats(up - 2)]
          : [NIECE, greats(down - 2)]
    return word(forms, sex, (plain) => {
      if (!halfOf) return `${marker}${prefix}${plain}`
      return prefix === '' ? `half-${plain}` : `half ${prefix}${plain}`
    })
  }

  const removed = Math.abs(up - down)
  const cousin = `${ordinalWord(Math.min(up, down) - 1)} cousin`
  const name = removed === 0 ? cousin : `${cousin} ${times(removed)} removed`
  return `${marker}${halfOf ? 'half ' : ''}${name}`
}

/** "great-", "great-great-", then "3rd great-" and so on. */
function greats(count: number): string {
  if (count === 0) return ''
  if (count <= 2) return 'great-'.repeat(count)
  return `${ordinalNumber(count)} great-`
}

function ordinalWord(n: number): string {
  return ORDINAL_WORDS[n - 1] ?? ordinalNumber(n)
}

function ordinalNumber(n: number): string {
  const lastTwo = n % 100
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${String(n)}${suffix}`
}

function times(n: number): string {
  if (n <= 2) return TIMES[n - 1] ?? ''
  return `${TIMES[n - 1] ?? String(n)} times`
}
