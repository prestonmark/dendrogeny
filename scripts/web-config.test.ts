import { describe, expect, it } from 'vitest'
import { webConfigFromOutputs } from './web-config.ts'

const OUTPUTS = {
  site_name: { value: 'Example Family Tree', type: 'string', sensitive: false },
  contact_email: { value: 'privacy@example.com', type: 'string', sensitive: false },
  creator_name: { value: 'Avery Example', type: 'string', sensitive: false },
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
      creatorName: 'Avery Example',
      signInUrl: 'https://auth.dev.example.com',
      clientId: 'client-1',
      issuer: 'https://cognito-idp.us-east-2.amazonaws.com/pool',
    })
  })

  it.each([
    'site_name',
    'contact_email',
    'creator_name',
    'auth_address',
    'web_client_id',
    'issuer',
  ])('fails when %s is missing', (name) => {
    const outputs = Object.fromEntries(Object.entries(OUTPUTS).filter(([key]) => key !== name))
    expect(() => webConfigFromOutputs(outputs)).toThrow(name)
  })

  it('refuses a build with a blank creator name (#179)', () => {
    const outputs = { ...OUTPUTS, creator_name: { value: '', type: 'string' } }
    expect(() => webConfigFromOutputs(outputs)).toThrow('creator_name')
  })
})
