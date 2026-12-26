import type { RecordRepository } from '../records/repository.ts'

/** For unit tests of routes that don't read family data: every call fails. */
export function unusedRecords(): RecordRepository {
  const unused = () => Promise.reject(new Error('This test does not use family records'))
  return {
    getTreeVersion: unused,
    get: unused,
    list: unused,
    write: unused,
    putMany: unused,
    deleteMany: unused,
  }
}
