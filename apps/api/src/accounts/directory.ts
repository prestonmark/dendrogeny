/**
 * Sign-in accounts, by user ID (Cognito's `sub`), as far as the API needs them (ADR 0012).
 * Route handlers only see this interface; Cognito code stays in cognito.ts.
 */
/** An account as the admin sees it (ADR 0012, #123). */
export interface Account {
  userId: string
  email?: string
  /** When the account was made. */
  createdAt?: string
  /** False while sign-in is turned off. */
  enabled: boolean
}

export interface AccountDirectory {
  /** The account's email, or undefined when there's no such account. */
  emailOf(userId: string): Promise<string | undefined>
  /**
   * Deletes the account, with its passkeys and linked Google sign-in. Done at once when the
   * account has already gone.
   */
  deleteAccount(userId: string): Promise<void>
  /** The user ID of the account with this email (trimmed and lowercased), if there is one. */
  findByEmail(email: string): Promise<string | undefined>
  /**
   * Creates an account for an invited person, with the email verified and no password, sending
   * nothing itself: the invitation is the API's own email. Answers with the new user ID.
   */
  createAccount(email: string): Promise<string>

  /**
   * One page of every account, and the cursor for the next when there's more. Throws
   * InvalidCursorError for a cursor it didn't give.
   */
  listAccounts(options: {
    cursor?: string
    limit: number
  }): Promise<{ accounts: Account[]; nextCursor?: string }>

  /** One account by user ID, or undefined when there's none. */
  getAccount(userId: string): Promise<Account | undefined>

  /**
   * Turns the account's sign-in on, or off, which also signs it out everywhere (#124). Does
   * nothing for an account that has gone.
   */
  setSignIn(userId: string, enabled: boolean): Promise<void>

  /** Whether the account is in the admins group; false for an account that has gone. */
  isAdmin(userId: string): Promise<boolean>
}

/**
 * Finds the account for the address, or creates one; `created` says which. An account made by
 * another request between the lookup and the creation is found again.
 */
export async function findOrCreateAccount(
  accounts: AccountDirectory,
  email: string,
): Promise<{ userId: string; created: boolean }> {
  const found = await accounts.findByEmail(email)
  if (found !== undefined) return { userId: found, created: false }
  try {
    return { userId: await accounts.createAccount(email), created: true }
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'UsernameExistsException') throw error
    const raced = await accounts.findByEmail(email)
    if (raced === undefined) throw error
    return { userId: raced, created: false }
  }
}
