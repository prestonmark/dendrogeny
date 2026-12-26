import type { ImportRepository } from '../imports/repository.ts'
import type { UploadSigner } from '../imports/uploads.ts'
import type { RecordRepository } from '../records/repository.ts'

/** For unit tests of routes that don't read family data: every call fails. */
export function unusedRecords(): RecordRepository {
  const unused = () => Promise.reject(new Error('This test does not use family records'))
  return {
    getTreeVersion: unused,
    get: unused,
    list: unused,
    hasRecords: unused,
    write: unused,
    putMany: unused,
    deleteMany: unused,
    putRawRecords: unused,
    listRawRecords: unused,
    deleteRawRecords: unused,
  }
}

/** For unit tests of routes other than imports: spread into createApp's dependencies. */
export function unusedImports(): { imports: ImportRepository; uploads: UploadSigner } {
  const unused = () => Promise.reject(new Error('This test does not use imports'))
  return {
    imports: {
      create: unused,
      get: unused,
      list: unused,
      start: unused,
      finish: unused,
      fail: unused,
    },
    uploads: { signImportUpload: unused },
  }
}
