// Stops an unattended apply that would delete or replace resources. The deploy workflow pipes
// `terraform show -json <plan>` into it for prod; a person can allow such a plan by starting
// the workflow by hand with allow-destroy. Prints only resource addresses.
// Run with: terraform show -json tfplan | node scripts/check-plan.ts
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

interface ResourceChange {
  address: string
  change: { actions: string[] }
}

function isPlan(value: unknown): value is { resource_changes?: ResourceChange[] } {
  if (typeof value !== 'object' || value === null || !('format_version' in value)) return false
  const changes = (value as { resource_changes?: unknown }).resource_changes
  return changes === undefined || Array.isArray(changes)
}

/** Addresses of resources the plan deletes or replaces, each with what happens to it. */
export function destructiveChanges(plan: unknown): string[] {
  if (!isPlan(plan)) throw new Error('Input is not a Terraform plan in JSON')
  return (plan.resource_changes ?? []).flatMap(({ address, change }) => {
    if (!change.actions.includes('delete')) return []
    return [`${address} (${change.actions.includes('create') ? 'replace' : 'delete'})`]
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destructive = destructiveChanges(JSON.parse(await text(process.stdin)))
  if (destructive.length > 0) {
    console.error('This plan deletes or replaces resources:')
    for (const line of destructive) console.error(`  ${line}`)
    console.error('To apply it anyway, run the Deploy workflow by hand with allow-destroy.')
    process.exit(1)
  }
  console.log('The plan deletes and replaces nothing.')
}
