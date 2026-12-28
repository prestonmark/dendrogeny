import { UserManager, WebStorageStateStore, type User } from 'oidc-client-ts'
import type { AppConfig } from '../config.ts'

export interface SignedInUser {
  /** From the ID token, for display only. The API never receives it (ADR 0003). */
  email: string | undefined
  accessToken: string
}

export interface SignOutOptions {
  /** The account has been deleted: land on the goodbye page. */
  goodbye?: boolean
}

/** Sign-in through Cognito's managed pages. The app's components only see this interface. */
export interface AuthClient {
  /** The current user, refreshing an expired session when possible; null if signed out. */
  getUser(): Promise<SignedInUser | null>
  /** Goes to the sign-in page. */
  signIn(): Promise<void>
  /** Finishes sign-in on /auth/callback by exchanging the code for tokens. */
  completeSignIn(url: string): Promise<SignedInUser>
  /**
   * Forgets the tokens and signs out of Cognito too, coming back to the home page, or to the
   * goodbye page once the account has been deleted (#121).
   */
  signOut(options?: SignOutOptions): Promise<void>
  /** Cognito's page for adding a passkey, which needs the sign-in session in this browser. */
  addPasskeyUrl(): string
}

function toSignedInUser(user: User): SignedInUser {
  const email = user.profile.email
  return { email: typeof email === 'string' ? email : undefined, accessToken: user.access_token }
}

/**
 * Authorization code flow with PKCE (ADR 0003). Tokens and sign-in state live in
 * sessionStorage, never localStorage: they last for the tab, and the strict content security
 * policy keeps other scripts out. Refresh tokens renew the access token before it expires.
 */
export function createCognitoAuthClient(
  config: AppConfig,
  origin: string = window.location.origin,
): AuthClient {
  const callbackUrl = `${origin}/auth/callback`
  const homeUrl = `${origin}/`
  // Cognito allows only the sign-out addresses listed in infra/modules/auth.
  const goodbyeUrl = `${origin}/goodbye`
  const store = new WebStorageStateStore({ store: window.sessionStorage })

  const manager = new UserManager({
    authority: config.issuer,
    client_id: config.clientId,
    redirect_uri: callbackUrl,
    post_logout_redirect_uri: homeUrl,
    response_type: 'code',
    scope: 'openid email profile',
    // Given directly, so the browser only talks to the sign-in address, which the content
    // security policy allows, and never fetches Cognito's discovery document.
    metadata: {
      issuer: config.issuer,
      authorization_endpoint: `${config.signInUrl}/oauth2/authorize`,
      token_endpoint: `${config.signInUrl}/oauth2/token`,
      revocation_endpoint: `${config.signInUrl}/oauth2/revoke`,
      end_session_endpoint: `${config.signInUrl}/logout`,
    },
    userStore: store,
    stateStore: store,
    loadUserInfo: false,
    automaticSilentRenew: true,
  })

  return {
    async getUser() {
      const user = await manager.getUser()
      if (!user) return null
      if (!user.expired) return toSignedInUser(user)
      try {
        const renewed = await manager.signinSilent()
        return renewed ? toSignedInUser(renewed) : null
      } catch {
        await manager.removeUser()
        return null
      }
    },

    async signIn() {
      await manager.signinRedirect()
    },

    async completeSignIn(url) {
      return toSignedInUser(await manager.signinRedirectCallback(url))
    },

    async signOut(options = {}) {
      try {
        await manager.revokeTokens(['refresh_token'])
      } catch {
        // Signing out of Cognito below ends the session anyway.
      }
      await manager.removeUser()
      // Cognito's logout takes client_id and logout_uri rather than the standard parameters.
      const logout = new URL(`${config.signInUrl}/logout`)
      logout.searchParams.set('client_id', config.clientId)
      logout.searchParams.set('logout_uri', options.goodbye === true ? goodbyeUrl : homeUrl)
      window.location.assign(logout.href)
    },

    addPasskeyUrl() {
      const url = new URL(`${config.signInUrl}/passkeys/add`)
      url.searchParams.set('client_id', config.clientId)
      url.searchParams.set('redirect_uri', callbackUrl)
      return url.href
    },
  }
}
