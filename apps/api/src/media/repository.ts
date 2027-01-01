import type { CheckedFileDetails } from '@dendrogeny/domain'

/** A checked file, and what it takes up with its smaller versions. */
export interface FileInUse extends CheckedFileDetails {
  total: number
}

/**
 * The files each tree has (ADR 0015). A file past its time counts as gone, though DynamoDB may
 * take days to delete its item.
 */
export interface FileRepository {
  /** The checked files with these IDs that the tree has, in no particular order. */
  getMany(treeId: string, fileIds: string[], at: Date): Promise<CheckedFileDetails[]>
  /** What the tree's files take up in bytes, counting every version. */
  totalBytes(treeId: string, at: Date): Promise<number>
  /**
   * Says a file is about to be kept, taking up `total` bytes, and is to go in a day. This comes
   * before storing it, so that whatever stops the check, nothing is stored that the table doesn't
   * know of. False if the tree already has the file.
   */
  reserve(treeId: string, fileId: string, total: number, at: Date): Promise<boolean>
  /**
   * Says a reserved file is stored, which lets a change use it and members see it. False if its
   * item has gone since, as when the tree is cleared, or something uses the file already.
   */
  finish(treeId: string, file: CheckedFileDetails): Promise<boolean>
  /**
   * Deletes those of these files that are to go, instead of waiting until they do (#243). Any in
   * use, and any the tree doesn't have, are left alone.
   */
  deleteUnused(treeId: string, fileIds: readonly string[]): Promise<void>
  /** Every file in use in the tree, which excludes those that are to go. */
  listInUse(treeId: string): Promise<FileInUse[]>
  /** Says a tree being filled has these files, in use already. Stops at the stop time. */
  putInUse(treeId: string, files: readonly FileInUse[], options: { stopAt: Date }): Promise<void>
}
