import { createLambdaStarter, type LambdaStarterOptions } from '../lambda-starter.ts'
import type { ClearRequest } from './event.ts'

export type { LambdaInvokeClient } from '../lambda-starter.ts'

/** Starts the clear function for a job the route has stored, without waiting for it. */
export interface ClearStarter {
  start(request: ClearRequest): Promise<void>
}

export function createLambdaClearStarter(options: LambdaStarterOptions): ClearStarter {
  return createLambdaStarter(options)
}
