import { describe, expect, it } from 'vitest'
import { UsageError } from '../invite/args.ts'
import { parseRestoreFilesArgs, planFileRestore, type BucketVersion } from './files.ts'

// `pnpm restore-files --env <dev|prod> [--apply]` (ADR 0015, #236): makes the media bucket hold
// the files a restored table names. S3 keeps what was deleted as old versions for 35 days, under
// a marker that says it was; removing the marker puts the file back.

const TREE = '11111111-1111-4111-8111-111111111111'
const fileId = (n: number) => `22222222-2222-7222-8222-${String(n).padStart(12, '0')}`
const [MILL, BRIDGE, REGISTER] = [fileId(1), fileId(2), fileId(3)]
const key = (id: string, version = 'original') => `trees/${TREE}/${id}/${version}`

const photo = (id: string) => ({ treeId: TREE, fileId: id, format: 'jpeg' as const })
const pdf = (id: string) => ({ treeId: TREE, fileId: id, format: 'pdf' as const })

const stored = (at: string, versionId = 'v1', isLatest = true): BucketVersion => ({
  key: at,
  versionId,
  isLatest,
  isMarker: false,
})
const marker = (at: string, versionId = 'm1', isLatest = true): BucketVersion => ({
  key: at,
  versionId,
  isLatest,
  isMarker: true,
})
/** The three versions of a photo, as the bucket lists each. */
const each = (id: string, list: (at: string) => BucketVersion[]) =>
  ['original', 'preview', 'small'].flatMap((version) => list(key(id, version)))
const NOTHING = { putBack: [], extra: [], missing: [] }

describe('planFileRestore', () => {
  it('does nothing when the bucket already holds what the table names', () => {
    const versions = [...each(MILL, (at) => [stored(at)]), stored(key(REGISTER))]
    expect(planFileRestore([photo(MILL), pdf(REGISTER)], versions)).toEqual(NOTHING)
  })

  it('puts back a file the table names that was deleted, however often it was', () => {
    const versions = each(MILL, (at) => [
      marker(at, 'm2'),
      marker(at, 'm1', false),
      stored(at, 'v1', false),
    ])
    expect(planFileRestore([photo(MILL)], versions)).toEqual({
      ...NOTHING,
      putBack: each(MILL, (at) => [marker(at, 'm2'), marker(at, 'm1', false)]).map(
        ({ key, versionId }) => ({ key, versionId }),
      ),
    })
  })

  it('names files stored since, which nothing in the restored table names', () => {
    const versions = [...each(BRIDGE, (at) => [stored(at)]), stored(key(REGISTER))]
    expect(planFileRestore([pdf(REGISTER)], versions)).toEqual({
      ...NOTHING,
      extra: each(BRIDGE, (at) => [stored(at)]).map(({ key }) => key),
    })
  })

  it('leaves a file alone that is deleted and not named', () => {
    const versions = [marker(key(MILL)), stored(key(MILL), 'v1', false)]
    expect(planFileRestore([], versions)).toEqual(NOTHING)
  })

  it('names a file too old to put back once, though all its versions are missing', () => {
    // The marker is still there, but what it hid has gone.
    expect(planFileRestore([photo(MILL)], [marker(key(MILL))])).toEqual({
      ...NOTHING,
      missing: [`${TREE}/${MILL}`],
    })
  })

  it("leaves out a check that hadn't finished, and keys that aren't a tree's files", () => {
    const unfinished = { treeId: TREE, fileId: MILL }
    const versions = [stored(key(MILL)), stored('uploads/a/b/original'), stored('trees/odd')]
    expect(planFileRestore([unfinished], versions)).toEqual(NOTHING)
  })
})

describe('parseRestoreFilesArgs', () => {
  it('changes nothing unless told to', () => {
    expect(parseRestoreFilesArgs(['--env', 'dev'])).toEqual({ env: 'dev', apply: false })
    expect(parseRestoreFilesArgs(['--env', 'prod', '--apply'])).toEqual({
      env: 'prod',
      apply: true,
    })
  })

  it.each([
    ['no environment', [], 'Missing --env'],
    ['an unknown one', ['--env', 'staging'], '--env must be dev or prod'],
    ['an unknown option', ['--env', 'dev', '--force'], "Unknown option '--force'"],
  ])('refuses %s', (_, args, message) => {
    expect(() => parseRestoreFilesArgs(args)).toThrow(UsageError)
    expect(() => parseRestoreFilesArgs(args)).toThrow(message)
  })
})
