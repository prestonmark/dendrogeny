import type { ClearJob, CloneJob, ImportJob, ImportJobReport, TreeGraph } from '@dendrogeny/domain'
import { vi } from 'vitest'
import type { Api } from '../api.ts'

// For component tests only: nothing in the app imports this.

export const TREE = '11111111-1111-4111-8111-111111111111'
export const JOB = '22222222-2222-4222-8222-222222222222'
export const TOKEN = 'access-token-1'

/** An Api of spies, whose every call fails unless the test gives its own. */
export function fakeApi(overrides: Partial<Api> = {}) {
  const unused = () => Promise.reject(new Error('This test does not use this call'))
  return {
    fetchMe: vi.fn<Api['fetchMe']>(overrides.fetchMe ?? unused),
    fetchGraph: vi.fn<Api['fetchGraph']>(overrides.fetchGraph ?? unused),
    startImport: vi.fn<Api['startImport']>(overrides.startImport ?? unused),
    uploadToStorage: vi.fn<Api['uploadToStorage']>(overrides.uploadToStorage ?? unused),
    startFileUpload: vi.fn<Api['startFileUpload']>(overrides.startFileUpload ?? unused),
    checkFile: vi.fn<Api['checkFile']>(overrides.checkFile ?? unused),
    downloadFile: vi.fn<Api['downloadFile']>(overrides.downloadFile ?? unused),
    fetchMediaRecord: vi.fn<Api['fetchMediaRecord']>(overrides.fetchMediaRecord ?? unused),
    fetchMedia: vi.fn<Api['fetchMedia']>(overrides.fetchMedia ?? unused),
    fetchFileLinks: vi.fn<Api['fetchFileLinks']>(overrides.fetchFileLinks ?? unused),
    fetchImport: vi.fn<Api['fetchImport']>(overrides.fetchImport ?? unused),
    fetchCurrentImport: vi.fn<Api['fetchCurrentImport']>(overrides.fetchCurrentImport ?? unused),
    fetchProposal: vi.fn<Api['fetchProposal']>(overrides.fetchProposal ?? unused),
    applyImport: vi.fn<Api['applyImport']>(overrides.applyImport ?? unused),
    rematchImport: vi.fn<Api['rematchImport']>(overrides.rematchImport ?? unused),
    startExport: vi.fn<Api['startExport']>(overrides.startExport ?? unused),
    startClear: vi.fn<Api['startClear']>(overrides.startClear ?? unused),
    fetchClear: vi.fn<Api['fetchClear']>(overrides.fetchClear ?? unused),
    startClone: vi.fn<Api['startClone']>(overrides.startClone ?? unused),
    fetchClone: vi.fn<Api['fetchClone']>(overrides.fetchClone ?? unused),
    fetchDuplicates: vi.fn<Api['fetchDuplicates']>(overrides.fetchDuplicates ?? unused),
    markDistinct: vi.fn<Api['markDistinct']>(overrides.markDistinct ?? unused),
    fetchHistory: vi.fn<Api['fetchHistory']>(overrides.fetchHistory ?? unused),
    fetchHistoryEntry: vi.fn<Api['fetchHistoryEntry']>(overrides.fetchHistoryEntry ?? unused),
    fetchPersonHistory: vi.fn<Api['fetchPersonHistory']>(overrides.fetchPersonHistory ?? unused),
    fetchSourceHistory: vi.fn<Api['fetchSourceHistory']>(overrides.fetchSourceHistory ?? unused),
    fetchMediaHistory: vi.fn<Api['fetchMediaHistory']>(overrides.fetchMediaHistory ?? unused),
    removeRecordHistory: vi.fn<Api['removeRecordHistory']>(overrides.removeRecordHistory ?? unused),
    fetchPerson: vi.fn<Api['fetchPerson']>(overrides.fetchPerson ?? unused),
    fetchFamily: vi.fn<Api['fetchFamily']>(overrides.fetchFamily ?? unused),
    fetchSource: vi.fn<Api['fetchSource']>(overrides.fetchSource ?? unused),
    fetchSources: vi.fn<Api['fetchSources']>(overrides.fetchSources ?? unused),
    setMyPerson: vi.fn<Api['setMyPerson']>(overrides.setMyPerson ?? unused),
    setHomePerson: vi.fn<Api['setHomePerson']>(overrides.setHomePerson ?? unused),
    saveChanges: vi.fn<Api['saveChanges']>(overrides.saveChanges ?? unused),
    createTree: vi.fn<Api['createTree']>(overrides.createTree ?? unused),
    renameTree: vi.fn<Api['renameTree']>(overrides.renameTree ?? unused),
    setDisplayName: vi.fn<Api['setDisplayName']>(overrides.setDisplayName ?? unused),
    startDeletion: vi.fn<Api['startDeletion']>(overrides.startDeletion ?? unused),
    fetchDeletion: vi.fn<Api['fetchDeletion']>(overrides.fetchDeletion ?? unused),
    fetchMembers: vi.fn<Api['fetchMembers']>(overrides.fetchMembers ?? unused),
    inviteMember: vi.fn<Api['inviteMember']>(overrides.inviteMember ?? unused),
    resendInvitation: vi.fn<Api['resendInvitation']>(overrides.resendInvitation ?? unused),
    changeRole: vi.fn<Api['changeRole']>(overrides.changeRole ?? unused),
    removeMember: vi.fn<Api['removeMember']>(overrides.removeMember ?? unused),
    leaveTree: vi.fn<Api['leaveTree']>(overrides.leaveTree ?? unused),
    fetchAccountDeletion: vi.fn<Api['fetchAccountDeletion']>(
      overrides.fetchAccountDeletion ?? unused,
    ),
    deleteAccount: vi.fn<Api['deleteAccount']>(overrides.deleteAccount ?? unused),
    fetchAdminUsers: vi.fn<Api['fetchAdminUsers']>(overrides.fetchAdminUsers ?? unused),
    fetchAdminUser: vi.fn<Api['fetchAdminUser']>(overrides.fetchAdminUser ?? unused),
    fetchAdminTrees: vi.fn<Api['fetchAdminTrees']>(overrides.fetchAdminTrees ?? unused),
    fetchAdminTree: vi.fn<Api['fetchAdminTree']>(overrides.fetchAdminTree ?? unused),
    createAdminTree: vi.fn<Api['createAdminTree']>(overrides.createAdminTree ?? unused),
    setSignIn: vi.fn<Api['setSignIn']>(overrides.setSignIn ?? unused),
    fetchUserDeletion: vi.fn<Api['fetchUserDeletion']>(overrides.fetchUserDeletion ?? unused),
    deleteUser: vi.fn<Api['deleteUser']>(overrides.deleteUser ?? unused),
    startAdminTreeDeletion: vi.fn<Api['startAdminTreeDeletion']>(
      overrides.startAdminTreeDeletion ?? unused,
    ),
  }
}

export const PARENT_A = '33333333-3333-4333-8333-333333333331'
export const PARENT_B = '33333333-3333-4333-8333-333333333332'
export const CHILD = '33333333-3333-4333-8333-333333333333'
export const UNNAMED = '33333333-3333-4333-8333-333333333334'
export const FAMILY = '44444444-4444-4444-8444-444444444441'

/** A made-up family: two partners, their child, and someone with no recorded name. */
export const GRAPH: TreeGraph = {
  treeVersion: 7,
  people: [
    {
      id: PARENT_A,
      sex: 'female',
      name: 'Ivy Larkspur',
      birth: { type: 'birth', date: 'about 1850', year: 1850 },
      death: { type: 'death', date: '1921', year: 1921 },
    },
    {
      id: PARENT_B,
      sex: 'male',
      name: 'Rowan Larkspur',
      birth: { type: 'birth', date: '1848', year: 1848 },
    },
    { id: CHILD, sex: 'unknown', name: 'Wren Larkspur' },
    { id: UNNAMED, sex: 'unknown', name: '' },
  ],
  families: [{ id: FAMILY, partners: [PARENT_A, PARENT_B], children: [{ personId: CHILD }] }],
}

export const EMPTY_GRAPH: TreeGraph = { treeVersion: 0, people: [], families: [] }

/** Answers with each result in turn, then keeps giving the last. */
export function inTurn<T>(...results: (T | Error)[]): () => Promise<T> {
  const queue = [...results]
  return () => {
    const next = queue.length > 1 ? queue.shift() : queue[0]
    if (next === undefined) return Promise.reject(new Error('no result'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }
}

/** A promise that never settles: the call is still under way. */
export function pending<T>(): Promise<T> {
  return new Promise<T>(() => undefined)
}

export const STARTED = {
  importId: JOB,
  upload: { url: 'https://transfers.example.com/', fields: { key: `imports/${TREE}/${JOB}` } },
  expiresAt: '2026-12-26T10:15:00.000Z',
}

/** The sample family's report, give or take. Made-up file; counts and codes only. */
export const REPORT: ImportJobReport = {
  counts: { people: 40, families: 15, sources: 3, citations: 12, notes: 4 },
  unusedSharedNotes: 1,
  restrictedRecords: 2,
  droppedChangeStamps: 0,
  keptRaw: [
    { tag: 'REPO', count: 1 },
    { tag: 'SUBM', count: 1 },
  ],
  warnings: [
    { code: 'unrecognised-value', count: 6, lineNumbers: [6, 8, 10, 12, 14] },
    { code: 'dropped-link', count: 1, lineNumbers: [18] },
  ],
  problems: [{ code: 'missing-trailer', count: 1, lineNumbers: [] }],
}

const base = { id: JOB, createdAt: '2026-12-26T10:00:00.000Z' }

export const importJobs = {
  waiting: { ...base, state: 'waiting', uploadExpiresAt: '2026-12-26T10:15:00.000Z' },
  running: { ...base, state: 'running', startedAt: '2026-12-26T10:01:00.000Z' },
  done: {
    ...base,
    state: 'done',
    startedAt: '2026-12-26T10:01:00.000Z',
    finishedAt: '2026-12-26T10:01:05.000Z',
    report: REPORT,
  },
  failed: (failure: Extract<ImportJob, { state: 'failed' }>['failure']): ImportJob => ({
    ...base,
    state: 'failed',
    startedAt: '2026-12-26T10:01:00.000Z',
    finishedAt: '2026-12-26T10:01:05.000Z',
    failure,
  }),
} satisfies Record<string, ImportJob | ((failure: never) => ImportJob)>

const clearBase = { id: JOB, startedAt: '2026-12-26T10:00:00.000Z' }

export const clearJobs = {
  running: { ...clearBase, state: 'running' },
  done: {
    ...clearBase,
    state: 'done',
    finishedAt: '2026-12-26T10:00:20.000Z',
    deleted: { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 },
  },
  failed: (failure: Extract<ClearJob, { state: 'failed' }>['failure']): ClearJob => ({
    ...clearBase,
    state: 'failed',
    finishedAt: '2026-12-26T10:00:20.000Z',
    failure,
  }),
} satisfies Record<string, ClearJob | ((failure: never) => ClearJob)>

const cloneBase = { id: JOB, startedAt: '2026-12-31T10:00:00.000Z' }

export const cloneJobs = {
  running: { ...cloneBase, state: 'running' },
  done: {
    ...cloneBase,
    state: 'done',
    finishedAt: '2026-12-31T10:00:20.000Z',
    copied: { people: 40, families: 15, sources: 1, rawRecords: 2 },
  },
  failed: (failure: Extract<CloneJob, { state: 'failed' }>['failure']): CloneJob => ({
    ...cloneBase,
    state: 'failed',
    finishedAt: '2026-12-31T10:00:20.000Z',
    failure,
  }),
} satisfies Record<string, CloneJob | ((failure: never) => CloneJob)>
