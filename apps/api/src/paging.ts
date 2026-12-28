/** A list's cursor that wasn't given by the list it was passed back to (400). */
export class InvalidCursorError extends Error {
  override name = 'InvalidCursorError'
}
