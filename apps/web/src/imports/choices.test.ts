import type { ImportProposal } from '@dendrogeny/domain'
import { beforeEach, describe, expect, it } from 'vitest'
import { fileId, IVY, PROPOSAL, ROWAN, WREN } from '../testing/review.ts'
import { CHILD, JOB, PARENT_A, PARENT_B } from '../testing/fake-api.ts'
import {
  acceptAll,
  acceptedPairs,
  clearAll,
  forgetChoices,
  loadChoices,
  matchedPeople,
  saveChoices,
  stillProposed,
  type Choices,
} from './choices.ts'

// What an owner has decided about a merged import's matches (#203). Made-up IDs only.

const treeId = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`
type Match = ImportProposal['matches'][number]
const match = (file: number, person: number, score: number, rest: Partial<Match> = {}): Match => ({
  file: fileId(file),
  person: treeId(person),
  score,
  band: 'sure',
  reasons: ['same_name'],
  differs: [],
  ...rest,
})
const files = (people: readonly { file: string }[]) => people.map(({ file }) => file)

describe('matchedPeople', () => {
  it("groups the file's people by their best match, each with every match they have", () => {
    const { sure, likely, possible } = matchedPeople([
      match(1, 1, 100),
      match(2, 2, 80, { band: 'likely' }),
      match(1, 3, 60, { band: 'possible' }),
      match(3, 3, 55, { band: 'possible' }),
    ])
    expect(files(sure)).toEqual([fileId(1)])
    expect(sure[0]?.matches.map(({ person }) => person)).toEqual([treeId(1), treeId(3)])
    expect(files(likely)).toEqual([fileId(2)])
    expect(files(possible)).toEqual([fileId(3)])
  })

  it('puts those whose best match has facts that differ first, then the best matches', () => {
    const { sure } = matchedPeople([
      match(1, 1, 100),
      match(2, 2, 95),
      match(3, 3, 90, { differs: ['birth'] }),
      match(4, 4, 85, { differs: ['sex'] }),
    ])
    expect(files(sure)).toEqual([fileId(3), fileId(4), fileId(1), fileId(2)])
  })
})

describe('acceptAll', () => {
  it('accepts the best match of everyone given who has no answer yet', () => {
    const { sure } = matchedPeople([match(1, 1, 100), match(2, 2, 95), match(3, 3, 90)])
    const before: Choices = { [fileId(2)]: null }
    expect(acceptAll(sure, before)).toEqual({
      [fileId(1)]: treeId(1),
      [fileId(2)]: null,
      [fileId(3)]: treeId(3),
    })
    expect(before).toEqual({ [fileId(2)]: null })
  })

  it('never gives one person in the tree to two in the file: the better match has them', () => {
    const { sure } = matchedPeople([
      match(1, 1, 90, { differs: ['birth'] }),
      match(2, 1, 100),
      match(3, 2, 95),
    ])
    const choices = acceptAll(sure, { [fileId(9)]: treeId(2) })
    expect(choices).toEqual({ [fileId(9)]: treeId(2), [fileId(2)]: treeId(1) })
  })
})

describe('clearAll', () => {
  it('forgets the answers for the people given, and only those', () => {
    const { sure } = matchedPeople([match(1, 1, 100), match(2, 2, 95)])
    expect(clearAll(sure, { [fileId(1)]: treeId(1), [fileId(3)]: null })).toEqual({
      [fileId(3)]: null,
    })
  })
})

describe('acceptedPairs', () => {
  it('gives the matches accepted, without those answered as new', () => {
    expect(acceptedPairs({ [IVY]: PARENT_A, [ROWAN]: null })).toEqual([
      { file: IVY, person: PARENT_A },
    ])
  })
})

describe('stillProposed', () => {
  it('drops answers to matches that comparing again no longer gives', () => {
    const choices = {
      [IVY]: PARENT_A,
      [ROWAN]: CHILD,
      [WREN]: null,
      [fileId(8)]: null,
    }
    expect(stillProposed(choices, PROPOSAL.matches)).toEqual({ [IVY]: PARENT_A, [WREN]: null })
  })
})

describe('keeping choices in the browser', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('gives them back for the same import, and nothing for another', () => {
    saveChoices(JOB, { [IVY]: PARENT_A, [ROWAN]: null })
    expect(loadChoices(JOB)).toEqual({ [IVY]: PARENT_A, [ROWAN]: null })
    expect(loadChoices(fileId(5))).toEqual({})
  })

  it("keeps only one import's, as a tree has one at a time", () => {
    saveChoices(fileId(5), { [IVY]: PARENT_B })
    saveChoices(JOB, { [IVY]: PARENT_A })
    expect(loadChoices(fileId(5))).toEqual({})
    forgetChoices()
    expect(loadChoices(JOB)).toEqual({})
    expect(localStorage).toHaveLength(0)
  })

  it('starts again when what was kept is not choices', () => {
    saveChoices(JOB, { [IVY]: PARENT_A })
    const key = localStorage.key(0) ?? ''
    for (const broken of ['not JSON', '{"importId":1}', 'null']) {
      localStorage.setItem(key, broken)
      expect(loadChoices(JOB)).toEqual({})
    }
  })
})
