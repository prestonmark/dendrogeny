import { parseArgs } from 'node:util'
import { z } from 'zod'
import { environmentSchema, UsageError, type Environment } from '../invite/args.ts'

export const ADMIN_USAGE = `Usage: pnpm admin --env <dev|prod> --email <address> [--remove]

Makes the person with this email the site's admin, or with --remove stops them being one, by
adding them to the user pool's admins group or removing them (ADR 0012). They need an account
already: invite them to a tree first. Uses your own AWS credentials, and prints user IDs only.`

export interface AdminOptions {
  env: Environment
  /** Trimmed and lowercased. */
  email: string
  remove: boolean
}

export function parseAdminArgs(args: string[]): AdminOptions {
  let values: { env?: string; email?: string; remove?: boolean }
  try {
    values = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        env: { type: 'string' },
        email: { type: 'string' },
        remove: { type: 'boolean' },
      },
    }).values
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'Invalid arguments', ADMIN_USAGE)
  }

  for (const option of ['env', 'email'] as const) {
    if (values[option] === undefined) throw new UsageError(`Missing --${option}`, ADMIN_USAGE)
  }
  const env = environmentSchema.safeParse(values.env)
  if (!env.success) throw new UsageError('--env must be dev or prod', ADMIN_USAGE)
  const email = z.email().safeParse(values.email?.trim().toLowerCase())
  if (!email.success) throw new UsageError('--email must be an email address', ADMIN_USAGE)

  return { env: env.data, email: email.data, remove: values.remove === true }
}
