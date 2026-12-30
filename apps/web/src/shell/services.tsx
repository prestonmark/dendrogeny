import { createContext, useContext } from 'react'
import type { Api } from '../api.ts'
import type { AuthClient, SignedInUser, SignOutOptions } from '../auth/auth-client.ts'

export type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** What every page can reach: the site's settings and its connections to the outside. */
export interface Services {
  siteName: string
  contactEmail: string
  /** Who built the site, named on the About page (#179). */
  creatorName: string
  auth: AuthClient
  api: Api
  sessionStore: SessionStore
  /**
   * True once after the address changes, so the next page heading takes focus; false after
   * that and on first load.
   */
  takeHeadingFocus: () => boolean
}

export const ServicesContext = createContext<Services | null>(null)

export function useServices(): Services {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('useServices outside the app')
  return services
}

/** The signed-in person, and what they can do with their session. */
export interface Session {
  user: SignedInUser
  /** Signs in again, coming back to the address the person is at. */
  signInAgain: () => void
  /** Forgets everything loaded, then signs out: to the goodbye page once the account has gone. */
  signOut: (options?: SignOutOptions) => void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession outside the signed-in pages')
  return session
}
