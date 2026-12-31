import type { ImportFailure } from '@dendrogeny/domain'

/** Why an import failed, for its owner. */
export const IMPORT_FAILURE_WORDS: Record<ImportFailure, string> = {
  unreadable_file: "This doesn't look like a GEDCOM file, or it couldn't be read.",
  unsupported_encoding:
    "This file uses an old character set (ANSEL) that isn't supported. Export it from your genealogy program again as UTF-8.",
  tree_not_empty: 'The tree already has people in it. Clear it first, then import.',
  file_too_large: 'The file was larger than allowed.',
  record_too_large: 'One record in the file is too large to store, so nothing was imported.',
  not_uploaded: "The file didn't arrive in time. Please try again.",
  timed_out: 'The import took too long and stopped. Clear the tree, then try again.',
  internal_error: 'Something went wrong while importing, so nothing was kept. Please try again.',
  // Only an import merged into a tree with data ends these ways.
  tree_changed: 'The tree kept changing while the file was compared with it.',
  expired: "This import wasn't reviewed within a week, so the file was deleted.",
  replaced: 'Another file was imported after this one, and took its place.',
}

/**
 * The same for an import merged into a tree with data. The tree is never cleared for it, and one
 * that stops part way leaves what it had written (ADR 0014).
 */
export const MERGE_FAILURE_WORDS: Record<ImportFailure, string> = {
  ...IMPORT_FAILURE_WORDS,
  record_too_large:
    'With what the file adds, one record would be too large to store, so nothing was imported.',
  timed_out:
    'The import took too long and stopped. Look at the tree before you try again: part of the file may have been added.',
  internal_error:
    'Something went wrong. Look at the tree before you try again: part of the file may have been added.',
}
