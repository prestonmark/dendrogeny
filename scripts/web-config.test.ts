import { describe, expect, it } from 'vitest'
import { webConfigFromOutputs } from './web-config.ts'

const OUTPUTS = {
  site_name: { value: 'Example Family Tree', type: 'string', sensitive: false },
  contact_email: { value: 'privacy@example.com', type: 'string', sensitive: false },
  auth_address: { value: 'auth.dev.example.com', type: 'string', sensitive: false },
  web_client_id: { value: 'client-1', type: 'string', sensitive: false },
  issuer: { value: 'https://cognito-idp.us-east-2.amazonaws.com/pool', type: 'string' },
  table_name: { value: 'not needed', type: 'string' },
}

describe('webConfigFromOutputs', () => {
  it('builds the web config from Terraform outputs', () => {
    expect(webConfigFromOutputs(OUTPUTS)).toEqual({
      siteName: 'Example Family Tree',
      contactEmail: 'privacy@example.com',
      signInUrl: 'https://auth.dev.example.com',
      clientId: 'client-1',
      issuer: 'https://cognito-idp.us-east-2.amazonaws.com/pool',
    })
  })

  it.each(['site_name', 'contact_email', 'auth_address', 'web_client_id', 'issuer'])(
    'fails when %s is missing',
    (name) => {
      const outputs = Object.fromEntries(Object.entries(OUTPUTS).filter(([key]) => key !== name))
      expect(() => webConfigFromOutputs(outputs)).toThrow(name)
    },
  )
})
