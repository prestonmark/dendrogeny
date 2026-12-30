import { newEntryId } from './ids.ts'
import type { HistoryAuthor, HistorySummary, StoredSummaryEntry } from './repository.ts'

/**
 * A summary entry for a change other than an edit (#209), by its author, made at that time.
 * Each change writes it with the change itself, so a refused change leaves none.
 */
export function summaryEntry(
  author: HistoryAuthor,
  summary: HistorySummary,
  at: Date,
): StoredSummaryEntry {
  return {
    entryId: newEntryId(at),
    at: at.toISOString(),
    userId: author.userId,
    ...(author.admin === true && { admin: true as const }),
    ...summary,
  }
}
