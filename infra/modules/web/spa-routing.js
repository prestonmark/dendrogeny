// CloudFront Function (cloudfront-js-2.0), viewer request, on the site's default behaviour.
// App routes such as /people/123 have no file extension, so they get the app's index.html
// and the browser router takes over. Files such as /assets/index-abc.js and /config.json
// pass through unchanged. The /api/* behaviour doesn't run this function, so API errors
// are never replaced by the app page (unlike CloudFront custom error responses).
function handler(event) {
  var request = event.request
  var lastSegment = request.uri.slice(request.uri.lastIndexOf('/') + 1)
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html'
  }
  return request
}
