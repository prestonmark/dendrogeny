import { describe, expect, it } from 'vitest'
import { TEST_USER_HEADER } from '../src/local/test-sign-in.ts'
import { bundleFunctions, findLocalInputs } from './bundle.ts'

// Bundling in memory takes about a second; the same check runs in `pnpm build`.
const result = await bundleFunctions({ write: false })

describe('Lambda bundles', () => {
  it('include every function', () => {
    const outputs = result.outputFiles.map((file) => file.path.replace(/^.*\/dist\//, ''))
    expect(outputs).toEqual(
      expect.arrayContaining([
        'api/index.mjs',
        'clear/index.mjs',
        'history/index.mjs',
        'import/index.mjs',
        'pre-sign-up/index.mjs',
      ]),
    )
  })

  it('leave out the local server, the test sign-in and test helpers', () => {
    expect(findLocalInputs(result.metafile)).toEqual([])
  })

  it("don't contain the test sign-in header anywhere", () => {
    for (const file of result.outputFiles.filter((output) => output.path.endsWith('.mjs'))) {
      // A boolean, so a failure names the file instead of printing a megabyte of bundle.
      expect(file.text.includes(TEST_USER_HEADER), file.path).toBe(false)
    }
  })
})

describe('findLocalInputs', () => {
  it('names each bundle that pulls in local or test code, and the files it pulled in', () => {
    const metafile = {
      inputs: {},
      outputs: {
        'dist/api/index.mjs': {
          bytes: 1,
          imports: [],
          exports: [],
          inputs: {
            'src/lambda.ts': { bytesInOutput: 1 },
            'src/local/test-sign-in.ts': { bytesInOutput: 1 },
            'src/testing/callers.ts': { bytesInOutput: 1 },
          },
        },
        'dist/pre-sign-up/index.mjs': {
          bytes: 1,
          imports: [],
          exports: [],
          inputs: {
            'src/triggers/pre-sign-up.ts': { bytesInOutput: 1 },
            'src/triggers/pre-sign-up.test.ts': { bytesInOutput: 1 },
          },
        },
      },
    }
    expect(findLocalInputs(metafile)).toEqual([
      { output: 'dist/api/index.mjs', input: 'src/local/test-sign-in.ts' },
      { output: 'dist/api/index.mjs', input: 'src/testing/callers.ts' },
      { output: 'dist/pre-sign-up/index.mjs', input: 'src/triggers/pre-sign-up.test.ts' },
    ])
  })
})
