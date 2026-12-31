import { createLambdaStarter, type LambdaStarterOptions } from '../lambda-starter.ts'
import type { ImportStepRequest } from './event.ts'

/** Starts the import function for a merged import's next step, without waiting for it. */
export interface ImportStarter {
  start(request: ImportStepRequest): Promise<void>
}

export function createLambdaImportStarter(options: LambdaStarterOptions): ImportStarter {
  return createLambdaStarter(options)
}
