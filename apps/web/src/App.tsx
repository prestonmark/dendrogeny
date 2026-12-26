import type { Me, Role } from '@dendrogeny/domain'
import { useEffect, useRef, useState } from 'react'
import { ApiError, type Api } from './api.ts'
import type { AuthClient, SignedInUser } from './auth/auth-client.ts'
import { GENERIC_SIGN_IN_ERROR, readCallback } from './auth/callback.ts'
import { ManageTree, managePath, NotOwner, treeIdFromManagePath } from './manage/ManageTree.tsx'
import { PrivacyPolicy } from './PrivacyPolicy.tsx'
import { Button, Status } from './ui.tsx'

/** Set while the one automatic retry after Google's linking error is under way. */
export const LINKING_RETRY_KEY = 'dendrogeny:linking-retry'

type RetryStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface AppProps {
  siteName: string
  /** Shown in the privacy policy. */
  contactEmail: string
  auth: AuthClient
  api: Api
  /** The address the app was opened at. Tests pass their own. */
  url?: URL
  /** Changes the address bar without reloading. */
  replaceUrl?: (path: string) => void
  retryStore?: RetryStore
}

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; user: SignedInUser }
  | { kind: 'sign-in-failed'; message: string }

function replaceBrowserUrl(path: string) {
  window.history.replaceState(null, '', path)
}

/** Works out who is signed in, finishing a sign-in first when Cognito has just sent us back. */
async function start({
  auth,
  url,
  replaceUrl,
  retryStore,
}: Required<Omit<AppProps, 'siteName' | 'contactEmail' | 'api'>>): Promise<State> {
  if (url.pathname === '/auth/callback') {
    const result = readCallback(url.search)
    replaceUrl('/')

    if (result.kind === 'code') {
      try {
        const user = await auth.completeSignIn(url.href)
        retryStore.removeItem(LINKING_RETRY_KEY)
        return { kind: 'signed-in', user }
      } catch {
        return { kind: 'sign-in-failed', message: GENERIC_SIGN_IN_ERROR }
      }
    }

    if (result.kind === 'error') {
      // Cognito fails the first Google sign-in after linking it to an invitation. Starting
      // again works, so do that once without bothering the person.
      if (result.linkingError && retryStore.getItem(LINKING_RETRY_KEY) === null) {
        retryStore.setItem(LINKING_RETRY_KEY, 'started')
        await auth.signIn()
        return { kind: 'loading' }
      }
      retryStore.removeItem(LINKING_RETRY_KEY)
      return { kind: 'sign-in-failed', message: result.message }
    }
    // Neither a code nor an error: back from adding a passkey, for example.
  }

  const user = await auth.getUser()
  return user ? { kind: 'signed-in', user } : { kind: 'signed-out' }
}

/** Public pages need no sign-in; everything else goes through it. */
export function App({ url = new URL(window.location.href), ...props }: AppProps) {
  if (url.pathname === '/privacy') {
    return <PrivacyPolicy siteName={props.siteName} contactEmail={props.contactEmail} />
  }
  return <SignInApp url={url} {...props} />
}

function SignInApp({
  siteName,
  auth,
  api,
  url,
  replaceUrl = replaceBrowserUrl,
  retryStore = window.sessionStorage,
}: Omit<AppProps, 'contactEmail' | 'url'> & { url: URL }) {
  const [state, setState] = useState<State>({ kind: 'loading' })
  // A sign-in code works once. React runs effects twice in development, so both runs share
  // one start-up instead of each exchanging the code.
  const starting = useRef<Promise<State> | null>(null)

  useEffect(() => {
    let current = true
    starting.current ??= start({ auth, url, replaceUrl, retryStore })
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
    // Start-up happens once, with the props the app was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const signIn = () => void auth.signIn()

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 p-6 sm:justify-center">
      <h1 className="text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
        {siteName}
      </h1>
      {state.kind === 'loading' && <Status>Loading…</Status>}
      {state.kind === 'signed-out' && <SignedOut onSignIn={signIn} />}
      {state.kind === 'sign-in-failed' && (
        <>
          <p role="alert" className="text-lg text-red-800">
            {state.message}
          </p>
          <Button onClick={signIn}>Try again</Button>
        </>
      )}
      {state.kind === 'signed-in' && (
        <SignedIn
          user={state.user}
          auth={auth}
          api={api}
          onSignIn={signIn}
          manageTreeId={treeIdFromManagePath(url.pathname)}
        />
      )}
      <footer className="mt-auto border-t border-stone-200 pt-4 text-sm text-stone-600 sm:mt-6">
        <a href="/privacy" className="underline underline-offset-2 hover:text-stone-900">
          Privacy
        </a>
      </footer>
    </main>
  )
}

function SignedOut({ onSignIn }: { onSignIn: () => void }) {
  return (
    <>
      <p className="text-lg text-stone-600">
        A private family tree for our relatives. Only invited people can sign in.
      </p>
      <Button onClick={onSignIn}>Sign in</Button>
      <p className="text-stone-600">
        Use the email address your invitation was sent to, or Google if it uses the same address.
      </p>
    </>
  )
}

type MeState =
  { kind: 'loading' } | { kind: 'loaded'; me: Me } | { kind: 'session-ended' } | { kind: 'failed' }

function SignedIn({
  user,
  auth,
  api,
  onSignIn,
  manageTreeId,
}: {
  user: SignedInUser
  auth: AuthClient
  api: Api
  onSignIn: () => void
  /** Set on a tree's manage page. */
  manageTreeId: string | undefined
}) {
  const [me, setMe] = useState<MeState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    api.fetchMe(user.accessToken).then(
      (result) => {
        if (current) setMe({ kind: 'loaded', me: result })
      },
      (error: unknown) => {
        if (!current) return
        const ended = error instanceof ApiError && error.status === 401
        setMe({ kind: ended ? 'session-ended' : 'failed' })
      },
    )
    return () => {
      current = false
    }
  }, [api, user.accessToken, attempt])

  const signOut = (
    <Button variant="secondary" onClick={() => void auth.signOut()}>
      Sign out
    </Button>
  )

  if (manageTreeId !== undefined && me.kind === 'loaded') {
    const tree = me.me.trees.find((candidate) => candidate.treeId === manageTreeId)
    return (
      <>
        {tree?.role === 'owner' ? (
          <ManageTree api={api} accessToken={user.accessToken} tree={tree} />
        ) : (
          <NotOwner />
        )}
        {signOut}
      </>
    )
  }

  return (
    <>
      <h2 className="text-2xl font-medium text-stone-900">
        {user.email ? `Hello, ${user.email}` : 'Hello'}
      </h2>

      <section aria-labelledby="trees-heading" className="flex flex-col gap-3">
        <h3 id="trees-heading" className="text-lg font-medium text-stone-900">
          Your family trees
        </h3>
        {me.kind === 'loading' && <Status>Loading your trees…</Status>}
        {me.kind === 'loaded' && <TreeList me={me.me} />}
        {me.kind === 'session-ended' && (
          <>
            <p role="alert" className="text-red-800">
              Your session has ended. Please sign in again.
            </p>
            <Button onClick={onSignIn}>Sign in again</Button>
          </>
        )}
        {me.kind === 'failed' && (
          <>
            <p role="alert" className="text-red-800">
              We couldn&apos;t load your trees.
            </p>
            <Button
              onClick={() => {
                setMe({ kind: 'loading' })
                setAttempt((count) => count + 1)
              }}
            >
              Try again
            </Button>
          </>
        )}
      </section>

      <section aria-labelledby="passkey-heading" className="flex flex-col gap-2">
        <h3 id="passkey-heading" className="text-lg font-medium text-stone-900">
          Sign in faster next time
        </h3>
        <p className="text-stone-600">
          A passkey lets you sign in with your face, fingerprint or screen lock instead of an
          emailed code.
        </p>
        <a
          href={auth.addPasskeyUrl()}
          className="w-full rounded-lg border border-stone-300 px-4 py-3 text-center font-medium text-stone-900 sm:w-auto sm:self-start"
        >
          Add a passkey
        </a>
      </section>

      {signOut}
    </>
  )
}

const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
}

function TreeList({ me }: { me: Me }) {
  if (me.trees.length === 0) {
    return (
      <p className="text-stone-600">
        You haven&apos;t been added to a family tree yet. Ask the person who invited you.
      </p>
    )
  }
  return (
    <ul className="flex flex-col divide-y divide-stone-200 rounded-lg border border-stone-200">
      {me.trees.map((tree) => (
        <li key={tree.treeId} className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="font-medium text-stone-900">{tree.name}</span>
          <span className="flex items-center gap-4">
            <span className="text-sm text-stone-600">{ROLE_LABELS[tree.role]}</span>
            {tree.role === 'owner' && (
              <a
                href={managePath(tree.treeId)}
                aria-label={`Manage ${tree.name}`}
                className="rounded px-2 py-1 text-sm font-medium text-stone-900 underline underline-offset-2 hover:bg-stone-100"
              >
                Manage
              </a>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}
