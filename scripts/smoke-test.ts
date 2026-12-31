// Checks a deployed environment from the outside. The deploy workflow runs it after each
// deploy and stops before prod if anything fails. Logs only check names and status codes.
// Run with: node scripts/smoke-test.ts https://dev.example.com
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface CheckResult {
  name: string
  ok: boolean
  detail?: string
}

type Fetch = typeof fetch

/** Headers set by the site's CloudFront response headers policy. */
const SECURITY_HEADERS: Record<string, RegExp> = {
  'strict-transport-security': /max-age=\d+/,
  // Photos are shown from the media bucket and uploaded to it (ADR 0015).
  'content-security-policy':
    /^(?=.*\bimg-src [^;]*-media-)(?=.*\bconnect-src [^;]*-media-).*frame-ancestors 'none'/,
  'x-content-type-options': /^nosniff$/,
  'x-frame-options': /^deny$/i,
  'referrer-policy': /^strict-origin-when-cross-origin$/,
  'permissions-policy': /^(?=.*\bcamera=\(\))(?=.*\bmicrophone=\(\))(?=.*\bgeolocation=\(\))/,
  'cross-origin-opener-policy': /^same-origin$/,
}

/** A path no file exists for: the app's router should get it. */
const DEEP_LINK = '/smoke-test/deep/link'

/** An API path that needs a token. API Gateway should refuse it before it reaches the API. */
const PROTECTED_API_PATH = '/api/smoke-test'

export async function runSmokeTests(
  siteUrl: string,
  fetchFn: Fetch = fetch,
): Promise<CheckResult[]> {
  const base = new URL(siteUrl)
  return Promise.all([
    check('home page returns the app with security headers', () => checkHome(base, fetchFn)),
    check('deep links return the app', () => checkDeepLink(base, fetchFn)),
    check('the privacy policy page returns the app', () => checkPage(base, '/privacy', fetchFn)),
    check('http redirects to https', () => checkHttpsRedirect(base, fetchFn)),
    check('API health check answers without signing in', () => checkApiHealth(base, fetchFn)),
    check('API rejects requests without a token', () => checkApiNeedsToken(base, fetchFn)),
  ])
}

const RETRIES = 4
const RETRY_WAIT_MS = 15_000

/**
 * Runs the tests until all pass, or a few times more: a changed header policy or function can
 * take CloudFront a minute to reach everywhere after a deploy.
 */
export async function untilPassing(
  run: () => Promise<CheckResult[]>,
  wait: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS)),
): Promise<CheckResult[]> {
  let results = await run()
  for (let retry = 0; retry < RETRIES && results.some(({ ok }) => !ok); retry += 1) {
    await wait()
    results = await run()
  }
  return results
}

async function check(name: string, run: () => Promise<string | undefined>): Promise<CheckResult> {
  try {
    const problem = await run()
    return problem === undefined ? { name, ok: true } : { name, ok: false, detail: problem }
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : 'request failed' }
  }
}

async function checkHome(base: URL, fetchFn: Fetch): Promise<string | undefined> {
  const response = await fetchFn(new URL('/', base), { redirect: 'manual' })
  const problem = expectHtml(response)
  if (problem) return problem
  const missing = Object.entries(SECURITY_HEADERS)
    .filter(([header, pattern]) => !pattern.test(response.headers.get(header) ?? ''))
    .map(([header]) => header)
  return missing.length > 0 ? `missing or unexpected headers: ${missing.join(', ')}` : undefined
}

async function checkDeepLink(base: URL, fetchFn: Fetch): Promise<string | undefined> {
  return checkPage(base, DEEP_LINK, fetchFn)
}

async function checkPage(base: URL, path: string, fetchFn: Fetch): Promise<string | undefined> {
  const response = await fetchFn(new URL(path, base), { redirect: 'manual' })
  const problem = expectHtml(response)
  if (problem) return problem
  const body = await response.text()
  return body.includes('<div id="root">') ? undefined : 'response is not the app page'
}

async function checkHttpsRedirect(base: URL, fetchFn: Fetch): Promise<string | undefined> {
  const insecure = new URL('/', base)
  insecure.protocol = 'http:'
  const response = await fetchFn(insecure, { redirect: 'manual' })
  const location = response.headers.get('location') ?? ''
  if (response.status !== 301) return `expected status 301, got ${response.status}`
  return location.startsWith(`https://${base.host}/`) ? undefined : 'redirect is not to https'
}

async function checkApiHealth(base: URL, fetchFn: Fetch): Promise<string | undefined> {
  const response = await fetchFn(new URL('/api/health', base), { redirect: 'manual' })
  if (response.status !== 200) return `expected status 200, got ${response.status}`
  const type = response.headers.get('content-type') ?? ''
  if (!type.startsWith('application/json')) return 'response is not the health check'
  const body: unknown = await response.json()
  const healthy =
    typeof body === 'object' && body !== null && 'status' in body && body.status === 'ok'
  return healthy ? undefined : 'response is not the health check'
}

async function checkApiNeedsToken(base: URL, fetchFn: Fetch): Promise<string | undefined> {
  const response = await fetchFn(new URL(PROTECTED_API_PATH, base), { redirect: 'manual' })
  return response.status === 401 ? undefined : `expected status 401, got ${response.status}`
}

function expectHtml(response: Response): string | undefined {
  if (response.status !== 200) return `expected status 200, got ${response.status}`
  const type = response.headers.get('content-type') ?? ''
  return type.startsWith('text/html') ? undefined : 'expected an HTML page'
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const siteUrl = process.argv[2]
  if (!siteUrl) {
    console.error('Usage: node scripts/smoke-test.ts <site URL>')
    process.exit(2)
  }
  const results = await untilPassing(() => runSmokeTests(siteUrl))
  for (const result of results) {
    console.log(
      `${result.ok ? 'pass' : 'FAIL'}  ${result.name}${result.detail ? `: ${result.detail}` : ''}`,
    )
  }
  process.exit(results.every((result) => result.ok) ? 0 : 1)
}
