import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { RouterProvider, type RouterHistory } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Api } from './api.ts'
import type { AuthClient } from './auth/auth-client.ts'
import { createQueryClient } from './query-client.ts'
import { createAppRouter } from './router.tsx'
import { ServicesContext, type Services, type SessionStore } from './shell/services.tsx'

export { RETURN_PATH_KEY } from './return-path.ts'
export { LINKING_RETRY_KEY } from './shell/SignInGate.tsx'

export interface AppProps {
  siteName: string
  /** Shown in the privacy policy. */
  contactEmail: string
  /** Named on the About page (#179). */
  creatorName: string
  auth: AuthClient
  api: Api
  /** The browser's history by default; tests pass one in memory. */
  history?: RouterHistory
  /** sessionStorage by default. */
  sessionStore?: SessionStore
  queryClient?: QueryClient
}

/** The app: its services, the data it has loaded, and its pages (ADR 0010). */
export function App({
  siteName,
  contactEmail,
  creatorName,
  auth,
  api,
  history,
  sessionStore = window.sessionStorage,
  queryClient,
}: AppProps) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  const [router] = useState(() => createAppRouter(history))
  const focusHeading = useRef(false)

  // Moving to another page puts focus on its heading; changes to the search part don't.
  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', (event) => {
        if (event.fromLocation && event.pathChanged) focusHeading.current = true
      }),
    [router],
  )

  const services = useMemo<Services>(
    () => ({
      siteName,
      contactEmail,
      creatorName,
      auth,
      api,
      sessionStore,
      takeHeadingFocus: () => {
        const take = focusHeading.current
        focusHeading.current = false
        return take
      },
    }),
    [siteName, contactEmail, creatorName, auth, api, sessionStore],
  )

  return (
    <ServicesContext.Provider value={services}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ServicesContext.Provider>
  )
}
