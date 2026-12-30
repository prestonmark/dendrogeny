import { WelcomePicture } from '../brand/Pictures.tsx'
import { useQueryClient } from '@tanstack/react-query'
import { Outlet, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AuthClient, SignedInUser } from '../auth/auth-client.ts'
import { GENERIC_SIGN_IN_ERROR, readCallback } from '../auth/callback.ts'
import { Loading } from '../brand/Loading.tsx'
import { RETURN_PATH_KEY, safeReturnPath } from '../return-path.ts'
import { Button, LINK } from '../ui.tsx'
import { usePageTitle } from './page.tsx'
import { SessionContext, useServices, type Session, type SessionStore } from './services.tsx'

/** Set while the one automatic retry after Google's linking error is under way. */
export const LINKING_RETRY_KEY = 'dendrogeny:linking-retry'

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; user: SignedInUser }
  | { kind: 'sign-in-failed'; message: string }
  | { kind: 'signing-out'; goodbye: boolean }

/**
 * Works out who is signed in, finishing a sign-in first when Cognito has just sent us back,
 * and returns the address to go to afterwards.
 */
async function start(
  auth: AuthClient,
  location: { pathname: string; href: string; search: string },
  store: SessionStore,
  replace: (path: string) => void,
): Promise<State> {
  if (location.pathname === '/auth/callback') {
    const callbackUrl = `${window.location.origin}${location.href}`
    const result = readCallback(location.search)
    const returnPath = safeReturnPath(store.getItem(RETURN_PATH_KEY))
    store.removeItem(RETURN_PATH_KEY)
    replace('/')

    if (result.kind === 'code') {
      try {
        const user = await auth.completeSignIn(callbackUrl)
        store.removeItem(LINKING_RETRY_KEY)
        if (returnPath !== undefined) replace(returnPath)
        return { kind: 'signed-in', user }
      } catch {
        return { kind: 'sign-in-failed', message: GENERIC_SIGN_IN_ERROR }
      }
    }

    if (result.kind === 'error') {
      // Cognito fails the first Google sign-in after linking it to an invitation. Starting
      // again works, so do that once without bothering the person.
      if (result.linkingError && store.getItem(LINKING_RETRY_KEY) === null) {
        store.setItem(LINKING_RETRY_KEY, 'started')
        await auth.signIn()
        return { kind: 'loading' }
      }
      store.removeItem(LINKING_RETRY_KEY)
      return { kind: 'sign-in-failed', message: result.message }
    }
    // Neither a code nor an error: back from adding a passkey, for example.
  }

  const user = await auth.getUser()
  return user ? { kind: 'signed-in', user } : { kind: 'signed-out' }
}

/** Every page but the public ones waits here for sign-in. */
export function SignInGate() {
  const { auth, sessionStore } = useServices()
  const router = useRouter()
  const queryClient = useQueryClient()
  const [state, setState] = useState<State>({ kind: 'loading' })
  // A sign-in code works once. React runs effects twice in development, so both runs share
  // one start-up instead of each exchanging the code.
  const starting = useRef<Promise<State> | null>(null)

  useEffect(() => {
    let current = true
    starting.current ??= start(auth, router.history.location, sessionStore, (path) => {
      router.history.replace(path)
    })
    starting.current.then(
      (next) => {
        if (current) setState(next)
      },
      () => {
        if (current) setState({ kind: 'sign-in-failed', message: GENERIC_SIGN_IN_ERROR })
      },
    )
    return () => {
      current = false
    }
    // Start-up happens once, at the address the app was opened at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Signing out first takes the pages away, so nothing loads the data again, then forgets it.
  const goodbye = state.kind === 'signing-out' && state.goodbye
  useEffect(() => {
    if (state.kind !== 'signing-out') return
    queryClient.clear()
    void (goodbye ? auth.signOut({ goodbye: true }) : auth.signOut())
  }, [state.kind, goodbye, queryClient, auth])

  /** Signs in, coming back to this address afterwards. */
  const signIn = useMemo(
    () => () => {
      sessionStore.setItem(RETURN_PATH_KEY, router.history.location.href)
      void auth.signIn()
    },
    [auth, sessionStore, router],
  )

  const session = useMemo<Session | undefined>(
    () =>
      state.kind === 'signed-in'
        ? {
            user: state.user,
            signInAgain: signIn,
            signOut: (options = {}) => {
              setState({ kind: 'signing-out', goodbye: options.goodbye === true })
            },
          }
        : undefined,
    [state, signIn],
  )

  if (session) {
    return (
      <SessionContext.Provider value={session}>
        <Outlet />
      </SessionContext.Provider>
    )
  }
  return (
    <Welcome>
      {(state.kind === 'loading' || state.kind === 'signing-out') && <Loading>Loading…</Loading>}
      {state.kind === 'signed-out' && <SignedOut onSignIn={signIn} />}
      {state.kind === 'sign-in-failed' && (
        <>
          <p role="alert" className="rounded-xl bg-error px-4 py-3 text-lg text-on-error">
            {state.message}
          </p>
          <Button onClick={() => void auth.signIn()}>Try again</Button>
        </>
      )}
    </Welcome>
  )
}

function Welcome({ children }: { children: ReactNode }) {
  const { siteName } = useServices()
  usePageTitle(undefined)
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 sm:justify-center">
      <WelcomePicture />
      <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{siteName}</h1>
      {children}
      <Footer />
    </main>
  )
}

function SignedOut({ onSignIn }: { onSignIn: () => void }) {
  return (
    <>
      <p className="text-lg text-quiet">
        A private family tree for our relatives. Only invited people can sign in.
      </p>
      <Button onClick={onSignIn}>Sign in</Button>
      <p className="text-quiet">
        Use the email address your invitation was sent to, or Google if it uses the same address.
      </p>
    </>
  )
}

export function Footer() {
  return (
    <footer className="mt-auto flex gap-4 border-t border-line pt-4 text-sm text-quiet sm:mt-6">
      <a href="/about" className={LINK}>
        About
      </a>
      <a href="/help" className={LINK}>
        Help
      </a>
      <a href="/privacy" className={LINK}>
        Privacy
      </a>
    </footer>
  )
}
