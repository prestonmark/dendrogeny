import { describe, expect, it, vi } from 'vitest'
import { runSmokeTests, untilPassing } from './smoke-test.ts'

const SITE = 'https://dev.example.com'
const APP_PAGE = '<!doctype html><html><body><div id="root"></div></body></html>'
const GOOD_HEADERS = {
  'content-type': 'text/html',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'content-security-policy': [
    "default-src 'self'",
    "img-src 'self' data: https://example-dev-media-1.s3.us-east-2.amazonaws.com",
    "connect-src 'self' https://example-dev-media-1.s3.us-east-2.amazonaws.com",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
}

type Route = () => Response

/** A fake site: each URL maps to a response, as a correctly deployed environment would answer. */
function fakeSite(overrides: Record<string, Route> = {}): typeof fetch {
  const routes: Record<string, Route> = {
    'https://dev.example.com/': () => new Response(APP_PAGE, { headers: GOOD_HEADERS }),
    'https://dev.example.com/smoke-test/deep/link': () =>
      new Response(APP_PAGE, { headers: GOOD_HEADERS }),
    'https://dev.example.com/privacy': () => new Response(APP_PAGE, { headers: GOOD_HEADERS }),
    'http://dev.example.com/': () =>
      new Response(null, { status: 301, headers: { location: 'https://dev.example.com/' } }),
    'https://dev.example.com/api/health': () => Response.json({ status: 'ok' }),
    'https://dev.example.com/api/smoke-test': () =>
      Response.json({ message: 'Unauthorized' }, { status: 401 }),
    ...overrides,
  }
  return (input) => {
    const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input.url
    const route = routes[url]
    return route ? Promise.resolve(route()) : Promise.reject(new Error(`unexpected request ${url}`))
  }
}

async function failures(fetchFn: typeof fetch) {
  const results = await runSmokeTests(SITE, fetchFn)
  return results.filter((result) => !result.ok)
}

describe('runSmokeTests', () => {
  it('passes for a correctly deployed site', async () => {
    expect(await failures(fakeSite())).toEqual([])
  })

  it.each(['img-src', 'connect-src'])(
    "fails when the security policy's %s leaves out the media bucket (#234)",
    async (directive) => {
      const policy = GOOD_HEADERS['content-security-policy']
      const headers = {
        ...GOOD_HEADERS,
        'content-security-policy': policy.replace(new RegExp(`(${directive} 'self')[^;]*`), '$1'),
      }
      const failed = await failures(
        fakeSite({ 'https://dev.example.com/': () => new Response(APP_PAGE, { headers }) }),
      )
      expect(failed.map(({ detail }) => detail)).toEqual([
        'missing or unexpected headers: content-security-policy',
      ])
    },
  )

  it('fails when a security header is missing', async () => {
    const headers: Record<string, string> = { ...GOOD_HEADERS }
    delete headers['content-security-policy']
    const failed = await failures(
      fakeSite({ 'https://dev.example.com/': () => new Response(APP_PAGE, { headers }) }),
    )
    expect(failed).toEqual([
      {
        name: 'home page returns the app with security headers',
        ok: false,
        detail: 'missing or unexpected headers: content-security-policy',
      },
    ])
  })

  // Added with the security review (#128, #146).
  it.each([
    ['permissions-policy', undefined],
    ['permissions-policy', 'camera=*'],
    ['cross-origin-opener-policy', undefined],
    ['cross-origin-opener-policy', 'unsafe-none'],
  ])('fails when %s is %s', async (header, value) => {
    const headers = new Headers(GOOD_HEADERS)
    if (value === undefined) headers.delete(header)
    else headers.set(header, value)
    const failed = await failures(
      fakeSite({ 'https://dev.example.com/': () => new Response(APP_PAGE, { headers }) }),
    )
    expect(failed.map((result) => result.detail)).toEqual([
      `missing or unexpected headers: ${header}`,
    ])
  })

  it('fails when a deep link is not the app page', async () => {
    const failed = await failures(
      fakeSite({
        'https://dev.example.com/smoke-test/deep/link': () =>
          new Response('<Error>AccessDenied</Error>', { status: 403 }),
      }),
    )
    expect(failed.map((result) => result.detail)).toEqual(['expected status 200, got 403'])
  })

  it('fails when the privacy policy page is missing', async () => {
    const failed = await failures(
      fakeSite({
        'https://dev.example.com/privacy': () =>
          new Response('<Error>AccessDenied</Error>', { status: 403 }),
      }),
    )
    expect(failed).toEqual([
      {
        name: 'the privacy policy page returns the app',
        ok: false,
        detail: 'expected status 200, got 403',
      },
    ])
  })

  it('fails when http is served instead of redirected', async () => {
    const failed = await failures(
      fakeSite({
        'http://dev.example.com/': () => new Response(APP_PAGE, { headers: GOOD_HEADERS }),
      }),
    )
    expect(failed.map((result) => result.detail)).toEqual(['expected status 301, got 200'])
  })

  it('fails when the redirect goes somewhere other than https on the same host', async () => {
    const failed = await failures(
      fakeSite({
        'http://dev.example.com/': () =>
          new Response(null, { status: 301, headers: { location: 'https://elsewhere.example/' } }),
      }),
    )
    expect(failed.map((result) => result.detail)).toEqual(['redirect is not to https'])
  })

  it('fails when /api is served by the web app instead of the API', async () => {
    const failed = await failures(
      fakeSite({
        'https://dev.example.com/api/health': () =>
          new Response(APP_PAGE, { headers: GOOD_HEADERS }),
      }),
    )
    expect(failed).toEqual([
      {
        name: 'API health check answers without signing in',
        ok: false,
        detail: 'response is not the health check',
      },
    ])
  })

  it('fails when the API health check is down', async () => {
    const failed = await failures(
      fakeSite({
        'https://dev.example.com/api/health': () =>
          Response.json({ message: 'Internal Server Error' }, { status: 500 }),
      }),
    )
    expect(failed.map((result) => result.detail)).toEqual(['expected status 200, got 500'])
  })

  it('fails when the API answers without a token', async () => {
    const failed = await failures(
      fakeSite({
        'https://dev.example.com/api/smoke-test': () =>
          Response.json({ error: 'not_found' }, { status: 404 }),
      }),
    )
    expect(failed).toEqual([
      {
        name: 'API rejects requests without a token',
        ok: false,
        detail: 'expected status 401, got 404',
      },
    ])
  })

  it('reports a network error as a failure instead of throwing', async () => {
    const failed = await failures(() => Promise.reject(new Error('getaddrinfo ENOTFOUND')))
    expect(failed).toHaveLength(6)
    expect(failed[0]?.detail).toBe('getaddrinfo ENOTFOUND')
  })
})

describe('untilPassing', () => {
  const failed = [{ name: 'home page', ok: false, detail: 'status 500' }]
  const passed = [{ name: 'home page', ok: true }]

  it('tries again after a wait while a new header policy reaches everywhere', async () => {
    const run = vi.fn().mockResolvedValueOnce(failed).mockResolvedValue(passed)
    const wait = vi.fn(() => Promise.resolve())
    expect(await untilPassing(run, wait)).toEqual(passed)
    expect(run).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledTimes(1)
  })

  it('gives up after a few tries, with what still fails', async () => {
    const run = vi.fn(() => Promise.resolve(failed))
    expect(await untilPassing(run, () => Promise.resolve())).toEqual(failed)
    expect(run).toHaveBeenCalledTimes(5)
  })
})
