import { createLambdaStarter, type LambdaStarterOptions } from '../lambda-starter.ts'
import type { CloneRequest } from './event.ts'

export type { LambdaInvokeClient } from '../lambda-starter.ts'

/** Starts the import function for a clone the route has stored, without waiting for it. */
export interface CloneStarter {
  start(request: CloneRequest): Promise<void>
}

export function createLambdaCloneStarter(options: LambdaStarterOptions): CloneStarter {
  return createLambdaStarter(options)
}
