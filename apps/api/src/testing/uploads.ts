import type { UploadStore } from '../imports/files.ts'

/** Uploaded files kept in memory, standing in for the transfers bucket in tests. */
export function createMemoryUploadStore() {
  const files = new Map<string, Uint8Array>()
  return {
    put(key: string, bytes: Uint8Array) {
      files.set(key, bytes)
    },
    has: (key: string) => files.has(key),
    read(key: string) {
      const bytes = files.get(key)
      return bytes
        ? Promise.resolve(bytes)
        : Promise.reject(new Error('No such upload in the memory store'))
    },
    delete(key: string) {
      files.delete(key)
      return Promise.resolve()
    },
  } satisfies UploadStore & Record<string, unknown>
}
