import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createApi, type Api } from './api.ts'
import { App } from './App.tsx'
import { createCognitoAuthClient, type AuthClient } from './auth/auth-client.ts'
import { loadConfig } from './config.ts'
import '@fontsource-variable/figtree'
import './index.css'

const element = document.getElementById('root')
if (!element) throw new Error('Missing #root element')
const root = createRoot(element)

interface Startup {
  siteName: string
  contactEmail: string
  creatorName: string
  auth: AuthClient
  api: Api
}

async function startup(): Promise<Startup> {
  // The end-to-end build signs in with a user the test names, against the local API (#82).
  // Vite replaces MODE, so other builds drop this branch and its chunk; the build checks.
  if (import.meta.env.MODE === 'e2e') {
    const e2e = await import('./testing/e2e-sign-in.ts')
    return {
      ...e2e.TEST_SITE,
      auth: e2e.createTestAuthClient(window.sessionStorage),
      api: createApi(e2e.createTestFetch()),
    }
  }
  const config = await loadConfig()
  return {
    siteName: config.siteName,
    contactEmail: config.contactEmail,
    creatorName: config.creatorName,
    auth: createCognitoAuthClient(config),
    api: createApi(),
  }
}

try {
  const { siteName, contactEmail, creatorName, auth, api } = await startup()
  document.title = siteName
  root.render(
    <StrictMode>
      <App
        siteName={siteName}
        contactEmail={contactEmail}
        creatorName={creatorName}
        auth={auth}
        api={api}
      />
    </StrictMode>,
  )
} catch (error) {
  console.error(error instanceof Error ? error.name : 'Startup failed')
  root.render(
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-4 p-6">
      <p role="alert" className="text-lg text-quiet">
        The site couldn&apos;t start. Please reload the page in a minute.
      </p>
    </main>,
  )
}
