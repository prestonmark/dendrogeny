/**
 * The graph's ETag: the tree version (ADR 0009). Weak, because the same version can be sent
 * compressed or not.
 */
export function treeEtag(treeVersion: number): string {
  return `W/"${String(treeVersion)}"`
}

/** The quoted part of an entity tag, for the weak comparison If-None-Match uses. */
function opaqueTag(tag: string): string {
  return tag.trim().replace(/^W\//, '')
}

/** True when an If-None-Match header names `etag`, or is `*`. */
export function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false
  if (header.trim() === '*') return true
  const wanted = opaqueTag(etag)
  return header.split(',').some((tag) => {
    const opaque = opaqueTag(tag)
    return opaque.startsWith('"') && opaque === wanted
  })
}
