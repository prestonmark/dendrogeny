/**
 * Codes, as a transaction's reasons or an error's own name, for DynamoDB refusing a write that
 * would work later: it met another transaction on an item, or there were too many at once.
 */
const BUSY_CODES = new Set([
  'TransactionConflict',
  'ThrottlingError',
  'ProvisionedThroughputExceeded',
  'ThrottlingException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
])

/** Whether DynamoDB refused a write only because it was busy, so the same one may work soon. */
export function refusedAsBusy(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.name !== 'TransactionCanceledException') return BUSY_CODES.has(error.name)
  const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []
  // With a failed condition as well, trying again would fail the same way.
  return (
    reasons.some(({ Code }) => Code !== undefined && BUSY_CODES.has(Code)) &&
    !reasons.some(({ Code }) => Code === 'ConditionalCheckFailed')
  )
}

/** Waits before trying again: a random time, up to twice as long after each attempt. */
export function backoff(attempt: number): Promise<void> {
  const delay = Math.random() * 50 * 2 ** attempt
  return new Promise((resolve) => setTimeout(resolve, delay))
}
