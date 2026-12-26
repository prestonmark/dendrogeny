// Bundles each Lambda entry point into dist/<function>/index.mjs, ready to zip, and refuses
// bundles that contain the local server or test code.
import { rm } from 'node:fs/promises'
import { bundleFunctions, findLocalInputs } from './bundle.ts'

const dist = new URL('../dist', import.meta.url)

await rm(dist, { recursive: true, force: true })

const result = await bundleFunctions({ write: true })

const local = findLocalInputs(result.metafile)
if (local.length > 0) {
  await rm(dist, { recursive: true, force: true })
  for (const { output, input } of local) console.error(`${output} includes ${input}`)
  throw new Error('Lambda bundles must not include local-only code; dist was removed')
}
