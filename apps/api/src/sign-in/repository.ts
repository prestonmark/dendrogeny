/**
 * Whether an account's sign-in is off, as the API sees it (ADR 0012, #124). Cognito doesn't
 * revoke access tokens already issued, so the API keeps its own mark, which the auth
 * middleware reads on every request.
 */
export interface SignInRepository {
  /** True while the admin has the account's sign-in turned off. Read strongly consistently. */
  isSignInOff: (userId: string) => Promise<boolean>
  /** Marks the account's sign-in off, saying when and by which admin. Can be repeated. */
  turnOff: (userId: string, by: string, at: Date) => Promise<void>
  /** Removes the mark. Can be repeated. */
  turnOn: (userId: string) => Promise<void>
}
