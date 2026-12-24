import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

interface CloudFrontRequest {
  uri: string
}
type Handler = (event: { request: CloudFrontRequest }) => CloudFrontRequest

// The function file is plain JavaScript in CloudFront's format (a global handler, no exports),
// so load it the way CloudFront does: run the source and pick up the handler.
const source = readFileSync(new URL('./spa-routing.js', import.meta.url), 'utf8')
const handler = runInNewContext(`${source}\nhandler`) as Handler

function routedUri(uri: string): string {
  return handler({ request: { uri } }).uri
}

describe('spa-routing CloudFront function', () => {
  it.each(['/', '/people/123', '/people/', '/trees/abc/people/def', '/auth/callback'])(
    'serves the app for the route %s',
    (uri) => {
      expect(routedUri(uri)).toBe('/index.html')
    },
  )

  it.each(['/index.html', '/config.json', '/assets/index-BCG5XVk-.js', '/favicon.ico'])(
    'passes the file %s through',
    (uri) => {
      expect(routedUri(uri)).toBe(uri)
    },
  )

  it('only looks at the last path segment for a file extension', () => {
    expect(routedUri('/v1.2/people')).toBe('/index.html')
  })
})
