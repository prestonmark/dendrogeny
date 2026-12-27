/**
 * Sign-in accounts, by user ID (Cognito's `sub`), as far as the API needs them (ADR 0012).
 * Route handlers only see this interface; Cognito code stays in cognito.ts.
 */
export interface AccountDirectory {
  /** The account's email, or undefined when there's no such account. */
  emailOf(userId: string): Promise<string | undefined>
  /**
   * Deletes the account, with its passkeys and linked Google sign-in. Done at once when the
   * account has already gone.
   */
  deleteAccount(userId: string): Promise<void>
}
