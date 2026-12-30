// Writes the web app's config.json from an environment's Terraform outputs, so the domain and
// IDs never need to be in this public repository. The deploy workflow writes it into the
// build; for local development it goes to apps/web/public (git-ignored).
// Run with: node scripts/web-config.ts <env> <output file>
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The web app's runtime settings; apps/web/src/config.ts validates the same shape. */
export interface WebConfig {
  siteName: string
  contactEmail: string
  /** Who built the site, named on the About page (#179). */
  creatorName: string
  signInUrl: string
  clientId: string
  issuer: string
}

/** Terraform's `output -json`: each output's value under its name. */
type TerraformOutputs = Record<string, { value?: unknown } | undefined>

function stringOutput(outputs: TerraformOutputs, name: string): string {
  const value = outputs[name]?.value
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Terraform output ${name} is missing. Has the environment been applied?`)
  }
  return value
}

export function webConfigFromOutputs(outputs: TerraformOutputs): WebConfig {
  return {
    siteName: stringOutput(outputs, 'site_name'),
    contactEmail: stringOutput(outputs, 'contact_email'),
    creatorName: stringOutput(outputs, 'creator_name'),
    signInUrl: `https://${stringOutput(outputs, 'auth_address')}`,
    clientId: stringOutput(outputs, 'web_client_id'),
    issuer: stringOutput(outputs, 'issuer'),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [env, outputFile] = process.argv.slice(2)
  if (!env || !/^(dev|prod)$/.test(env) || !outputFile) {
    console.error('Usage: node scripts/web-config.ts <dev|prod> <output file>')
    process.exit(2)
  }
  const root = fileURLToPath(new URL('..', import.meta.url))
  const json = execFileSync('terraform', [`-chdir=infra/envs/${env}`, 'output', '-json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const config = webConfigFromOutputs(JSON.parse(json) as TerraformOutputs)
  writeFileSync(outputFile, `${JSON.stringify(config, null, 2)}\n`)
  console.log(`Wrote ${outputFile} for ${env}`)
}
