/**
 * Each account's display name (#171, ADR 0012): the name the site shows for them, which only
 * they set and see. Never logged.
 */
export interface NameRepository {
  /** The name, or undefined when none is set. Read strongly consistently. */
  getName: (userId: string) => Promise<string | undefined>
  /** Sets the name, already checked by the domain's schema, or clears it with null. */
  setName: (userId: string, name: string | null) => Promise<void>
}
