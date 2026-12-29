import { MAX_TREE_NAME_LENGTH, roleSchema, treeNameProblem, type Role } from '@dendrogeny/domain'
import { parseArgs } from 'node:util'
import { z } from 'zod'

export const USAGE = `Usage: pnpm invite --env <dev|prod> --email <address> --role <owner|editor|viewer>
                   [--tree <tree ID>] [--name <tree name>]

Adds a person to a tree, creating their sign-in account if they don't have one. Uses your own
AWS credentials. When the environment has no tree yet, --name creates one and the person must
be its owner. When it has several trees, choose one with --tree.`

export const environmentSchema = z.enum(['dev', 'prod'])
export type Environment = z.infer<typeof environmentSchema>

export interface InviteOptions {
  env: Environment
  /** Trimmed and lowercased. */
  email: string
  role: Role
  treeId?: string
  treeName?: string
}

/** A problem with the command line. The message ends with the usage. */
export class UsageError extends Error {
  override name = 'UsageError'

  constructor(problem: string, usage = USAGE) {
    super(`${problem}\n\n${usage}`)
  }
}

const TREE_ID = /^[A-Za-z0-9-]{1,64}$/

export function parseInviteArgs(args: string[]): InviteOptions {
  let values: Record<string, string | undefined>
  try {
    values = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        env: { type: 'string' },
        email: { type: 'string' },
        role: { type: 'string' },
        tree: { type: 'string' },
        name: { type: 'string' },
      },
    }).values
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'Invalid arguments')
  }

  for (const option of ['env', 'email', 'role'] as const) {
    if (values[option] === undefined) throw new UsageError(`Missing --${option}`)
  }

  const env = environmentSchema.safeParse(values.env)
  if (!env.success) throw new UsageError('--env must be dev or prod')

  const email = z.email().safeParse(values.email?.trim().toLowerCase())
  if (!email.success) throw new UsageError('--email must be an email address')

  const role = roleSchema.safeParse(values.role)
  if (!role.success) throw new UsageError('--role must be owner, editor or viewer')

  const options: InviteOptions = { env: env.data, email: email.data, role: role.data }

  if (values.tree !== undefined) {
    if (!TREE_ID.test(values.tree)) throw new UsageError('--tree must be a tree ID')
    options.treeId = values.tree
  }

  if (values.name !== undefined) {
    const name = values.name.trim()
    const problem = treeNameProblem(name)
    if (problem === 'web_address') throw new UsageError("--name can't contain a web address")
    if (problem !== undefined) {
      throw new UsageError(`--name must be 1 to ${String(MAX_TREE_NAME_LENGTH)} characters`)
    }
    options.treeName = name
  }

  return options
}
