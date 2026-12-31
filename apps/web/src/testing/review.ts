import type { ImportJob, ImportProposal, Person } from '@dendrogeny/domain'
import { parseDate } from '@dendrogeny/domain'
import { importJobs, JOB, PARENT_A, PARENT_B, CHILD, REPORT } from './fake-api.ts'

// For component tests only: a made-up file compared with the Larkspur family in fake-api.ts.
// Ivy is surely in the tree, Rowan probably is but was born in another year, Wren may be, and
// Fern is new.

export const fileId = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`
export const [IVY, ROWAN, WREN, FERN] = [fileId(1), fileId(2), fileId(3), fileId(4)] as const

const person = (id: string, given: string, sex: Person['sex'], born?: string): Person => ({
  id,
  sex,
  names: [{ given, surname: 'Larkspur' }],
  ...(born !== undefined && { events: [{ type: 'birth', date: parseDate(born).date }] }),
  version: 1,
})

export const PROPOSAL: ImportProposal = {
  counts: {
    people: { sure: 1, likely: 1, possible: 1, new: 1 },
    differing: 1,
    families: 1,
    sources: { matched: 0, new: 0 },
  },
  matches: [
    {
      file: IVY,
      person: PARENT_A,
      score: 100,
      band: 'sure',
      reasons: ['same_permanent_id'],
      differs: [],
    },
    {
      file: ROWAN,
      person: PARENT_B,
      score: 82,
      band: 'likely',
      reasons: ['same_name', 'same_partner'],
      differs: ['birth'],
    },
    {
      file: WREN,
      person: CHILD,
      score: 55,
      band: 'possible',
      reasons: ['same_surname', 'nickname', 'different_father'],
      differs: [],
    },
  ],
  file: {
    people: [
      {
        id: IVY,
        sex: 'female',
        name: 'Ivy Larkspur',
        birth: { type: 'birth', date: 'about 1850', year: 1850 },
      },
      {
        id: ROWAN,
        sex: 'male',
        name: 'Rowan Larkspur',
        birth: { type: 'birth', date: '1846', year: 1846 },
      },
      { id: WREN, sex: 'unknown', name: 'Wrennie Larkspur' },
      { id: FERN, sex: 'female', name: 'Fern Larkspur' },
    ],
    families: [
      { id: fileId(9), partners: [IVY, ROWAN], children: [{ personId: WREN }, { personId: FERN }] },
    ],
  },
  details: {
    file: [
      person(IVY, 'Ivy', 'female', 'ABT 1850'),
      person(ROWAN, 'Rowan', 'male', '1846'),
      person(WREN, 'Wrennie', 'unknown'),
    ],
    tree: [
      person(PARENT_A, 'Ivy', 'female', 'ABT 1850'),
      person(PARENT_B, 'Rowan', 'male', '1848'),
      person(CHILD, 'Wren', 'unknown'),
    ],
  },
}

const base = { id: JOB, createdAt: '2026-12-26T10:00:00.000Z' }
const startedAt = '2026-12-26T10:01:00.000Z'

export const reviewJobs = {
  matching: { ...base, state: 'matching', startedAt },
  review: {
    ...base,
    state: 'review',
    matchedAt: '2026-12-26T10:01:09.000Z',
    expiresAt: '2027-01-02T12:00:00.000Z',
    // The tree's version in fake-api.ts.
    treeVersion: 7,
    counts: PROPOSAL.counts,
    proposal: {
      url: 'https://transfers.example.com/proposals/one?X-Amz-Signature=sig',
      expiresAt: '2026-12-26T10:16:09.000Z',
    },
  },
  applying: { ...base, state: 'applying', startedAt },
  done: {
    ...importJobs.done,
    report: {
      ...REPORT,
      merge: {
        matched: 2,
        added: { people: 2, families: 0, sources: 1 },
        changed: { people: 1, families: 1, sources: 0 },
        conflicts: [
          { personId: PARENT_B, fact: 'birth' },
          { personId: PARENT_B, fact: 'parents' },
        ],
        conflictCount: 2,
      },
    },
  },
} satisfies Record<string, ImportJob>
