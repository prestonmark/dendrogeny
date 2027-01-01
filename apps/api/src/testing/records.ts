import type { ClearRepository } from '../clear/repository.ts'
import type { ClearStarter } from '../clear/starter.ts'
import type { CloneRepository } from '../clones/repository.ts'
import type { CloneStarter } from '../clones/starter.ts'
import type { AccountDirectory } from '../accounts/directory.ts'
import type { Site } from '../email/invitation.ts'
import type { Mailer } from '../email/mailer.ts'
import type { DistinctRepository } from '../duplicates/repository.ts'
import type { ExportStore } from '../exports/files.ts'
import type { HistoryRepository } from '../history/repository.ts'
import type { ProposalStore } from '../imports/files.ts'
import type { ImportStarter } from '../imports/starter.ts'
import type { ImportRepository } from '../imports/repository.ts'
import type { UploadSigner } from '../imports/uploads.ts'
import type { PersonLinkRepository } from '../links/repository.ts'
import type { FileRepository } from '../media/repository.ts'
import type { MediaStorage } from '../media/storage.ts'
import type { RecordRepository } from '../records/repository.ts'
import { createMemoryNameRepository } from '../names/memory.ts'
import type { NameRepository } from '../names/repository.ts'
import { createMemorySignInRepository } from '../sign-in/memory.ts'
import type { SignInRepository } from '../sign-in/repository.ts'
import type { TreeRepository } from '../trees/repository.ts'

/** For unit tests of routes that don't read family data: every call fails. */
export function unusedRecords(): RecordRepository {
  const unused = () => Promise.reject(new Error('This test does not use family records'))
  return {
    getTreeVersion: unused,
    get: unused,
    list: unused,
    listMedia: unused,
    hasRecords: unused,
    write: unused,
    putMany: unused,
    applyImport: unused,
    deleteMany: unused,
    putRawRecords: unused,
    listRawRecords: unused,
    deleteRawRecords: unused,
    runningJob: unused,
    getTreeState: unused,
    deleteAll: unused,
  }
}

/**
 * For unit tests of routes that use only memberships and records: spread into createApp's
 * dependencies. Every call fails, except that no one's sign-in is off.
 */
export function unusedDependencies(): {
  trees: TreeRepository
  imports: ImportRepository
  uploads: UploadSigner
  proposals: ProposalStore
  files: FileRepository
  mediaStorage: MediaStorage
  importStarter: ImportStarter
  exportStore: ExportStore
  clears: ClearRepository
  clearStarter: ClearStarter
  clones: CloneRepository
  cloneStarter: CloneStarter
  links: PersonLinkRepository
  distinct: DistinctRepository
  accounts: AccountDirectory
  signIns: SignInRepository
  names: NameRepository
  history: HistoryRepository
  mailer: Mailer
  site: Site
} {
  const unused = () => Promise.reject(new Error('This test does not use these dependencies'))
  return {
    trees: {
      listTreeIds: unused,
      getTree: unused,
      createTreeWithOwner: unused,
      renameTree: unused,
      getTreeInfo: unused,
      listTrees: unused,
    },
    imports: {
      create: unused,
      get: unused,
      list: unused,
      start: unused,
      finish: unused,
      fail: unused,
      startMatching: unused,
      rematch: unused,
      claim: unused,
      review: unused,
      startApplying: unused,
    },
    uploads: { signImportUpload: unused },
    proposals: { read: unused, save: unused, delete: unused, signDownload: unused },
    files: {
      getMany: unused,
      totalBytes: unused,
      reserve: unused,
      finish: unused,
      deleteUnused: unused,
      listInUse: unused,
      putInUse: unused,
    },
    mediaStorage: {
      signUpload: unused,
      readUpload: unused,
      deleteUpload: unused,
      keep: unused,
      copy: unused,
      deleteFiles: unused,
      signView: unused,
    },
    importStarter: { start: unused },
    exportStore: { save: unused, signDownload: unused },
    clears: { start: unused, get: unused, finish: unused, finishDeletion: unused, fail: unused },
    clearStarter: { start: unused },
    clones: { start: unused, get: unused, claim: unused, finish: unused, fail: unused },
    cloneStarter: { start: unused },
    links: { setHomePerson: unused, setOwnPerson: unused },
    distinct: { list: unused, add: unused, putMany: unused },
    accounts: {
      emailOf: unused,
      deleteAccount: unused,
      findByEmail: unused,
      createAccount: unused,
      listAccounts: unused,
      getAccount: unused,
      setSignIn: unused,
      isAdmin: unused,
    },
    // Everyone's sign-in is on.
    signIns: createMemorySignInRepository(),
    names: createMemoryNameRepository(),
    history: {
      list: unused,
      get: unused,
      getMany: unused,
      add: unused,
      getCopy: unused,
      listCopies: unused,
      removeCopies: unused,
      saveCopy: unused,
      saveTogether: unused,
      entriesBetween: unused,
    },
    mailer: { send: unused },
    site: { name: 'Unused site', url: 'https://unused.example.com' },
  }
}
