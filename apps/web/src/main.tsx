import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createApi } from './api.ts'
import { App } from './App.tsx'
import { createCognitoAuthClient } from './auth/auth-client.ts'
import { loadConfig } from './config.ts'
import '@fontsource-variable/figtree'
import './index.css'

const element = document.getElementById('root')
if (!element) throw new Error('Missing #root element')
const root = createRoot(element)

try {
  const config = await loadConfig()
  document.title = config.siteName
  root.render(
    <StrictMode>
      <App
        siteName={config.siteName}
        contactEmail={config.contactEmail}
        auth={createCognitoAuthClient(config)}
        api={createApi()}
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
