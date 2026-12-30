import { describe, expect, it } from 'vitest'
import { loadConfig } from './config.ts'

const CONFIG = {
  siteName: 'Example Family Tree',
  contactEmail: 'privacy@example.com',
  creatorName: 'Avery Example',
  signInUrl: 'https://auth.example.com',
  clientId: 'client-1',
  issuer: 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_example',
}

function serving(body: unknown, status = 200): typeof fetch {
  return () => Promise.resolve(Response.json(body, { status }))
}

describe('loadConfig', () => {
  it('reads /config.json', async () => {
    expect(await loadConfig(serving(CONFIG))).toEqual(CONFIG)
  })

  it('fails when the file is missing', async () => {
    await expect(loadConfig(serving({}, 404))).rejects.toThrow('404')
  })

  it.each([
    ['a missing client ID', { ...CONFIG, clientId: undefined }],
    ['a contact that is not an email address', { ...CONFIG, contactEmail: 'privacy' }],
    ['a missing creator name (#179)', { ...CONFIG, creatorName: undefined }],
    ['a blank creator name (#179)', { ...CONFIG, creatorName: '   ' }],
    ['a sign-in address without https', { ...CONFIG, signInUrl: 'http://auth.example.com' }],
    ['an issuer that is not an address', { ...CONFIG, issuer: 'not a url' }],
  ])('rejects %s', async (_case, body) => {
    await expect(loadConfig(serving(body))).rejects.toThrow()
  })
})
