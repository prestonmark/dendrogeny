import type { Me } from '@dendrogeny/domain'
import { Hono, type ErrorHandler } from 'hono'
import { compress } from 'hono/compress'
import { accountRoutes } from './accounts/deletion.ts'
import type { AccountDirectory } from './accounts/directory.ts'
import { adminRoutes } from './admin/routes.ts'
import { createAuth, type AuthEnv, type ClaimsReader } from './auth/middleware.ts'
import { changeRoutes } from './changes/route.ts'
import type { ClearRepository } from './clear/repository.ts'
import { clearRoutes } from './clear/route.ts'
import type { ClearStarter } from './clear/starter.ts'
import type { CloneRepository } from './clones/repository.ts'
import { cloneRoutes } from './clones/route.ts'
import type { CloneStarter } from './clones/starter.ts'
import type { DistinctRepository } from './duplicates/repository.ts'
import { duplicateRoutes } from './duplicates/route.ts'
import type { Site } from './email/invitation.ts'
import type { Mailer } from './email/mailer.ts'
import type { ExportStore } from './exports/files.ts'
import { exportRoutes } from './exports/routes.ts'
import { graphRoutes } from './graph/route.ts'
import type { ImportRepository } from './imports/repository.ts'
import { discardingProposals } from './imports/discard.ts'
import type { ProposalStore } from './imports/files.ts'
import { importRoutes } from './imports/routes.ts'
import type { ImportStarter } from './imports/starter.ts'
import type { UploadSigner } from './imports/uploads.ts'
import { linkRoutes } from './links/route.ts'
import type { PersonLinkRepository } from './links/repository.ts'
import { invitationRoutes } from './members/invitations.ts'
import { fileRoutes } from './media/file-routes.ts'
import type { FileRepository } from './media/repository.ts'
import { mediaRoutes } from './media/route.ts'
import type { MediaStorage } from './media/storage.ts'
import type { MembershipRepository } from './members/repository.ts'
import { memberRoutes } from './members/routes.ts'
import type { NameRepository } from './names/repository.ts'
import type { HistoryRepository } from './history/repository.ts'
import { historyRoutes } from './history/route.ts'
import { forgettingNames, nameRoutes } from './names/route.ts'
import type { RecordRepository } from './records/repository.ts'
import type { SignInRepository } from './sign-in/repository.ts'
import { recordRoutes } from './records/routes.ts'
import type { TreeRepository } from './trees/repository.ts'
import { treeRoutes } from './trees/route.ts'

export interface AppDependencies {
  memberships: MembershipRepository
  records: RecordRepository
  trees: TreeRepository
  imports: ImportRepository
  /** Makes upload links for the transfers bucket. */
  uploads: UploadSigner
  /** What merged imports keep in the transfers bucket while they're reviewed (ADR 0014). */
  proposals: ProposalStore
  /** The files of each tree's photos and documents (ADR 0015). */
  files: FileRepository
  /** The media bucket, where those files are kept. */
  mediaStorage: MediaStorage
  /** Starts the import function for a merged import's next step. */
  importStarter: ImportStarter
  /** Saves exports in the transfers bucket and makes their download links. */
  exportStore: ExportStore
  clears: ClearRepository
  /** Starts the clear function for a stored job. */
  clearStarter: ClearStarter
  clones: CloneRepository
  /** Starts the import function for a stored clone. */
  cloneStarter: CloneStarter
  /** The tree's home person and each member's own person. */
  links: PersonLinkRepository
  /** People marked as not the same person, which aren't suggested as duplicates (ADR 0014). */
  distinct: DistinctRepository
  /** Sign-in accounts: finding and creating them for invitations, and deleting them. */
  accounts: AccountDirectory
  /** Accounts whose sign-in the admin has turned off, which the API refuses (ADR 0012). */
  signIns: SignInRepository
  /** Each account's display name (#171), which deleting the account removes. */
  names: NameRepository
  /** Each tree's history of edits and other changes (ADR 0014). */
  history: HistoryRepository
  /** Sends invitation emails. */
  mailer: Mailer
  /** The site's name and address, for emails. */
  site: Site
  /** How to read the verified token claims; differs between Lambda and a local server. */
  getClaims: ClaimsReader
  /** How many accounts or trees one page of the admin's lists holds; tests make it small. */
  adminPageSize?: number
}

/** Logs only the error type: messages can quote stored data or request values. */
export const handleError: ErrorHandler = (error, c) => {
  console.error(JSON.stringify({ level: 'error', errorType: error.name }))
  return c.json({ error: 'internal_error' }, 500)
}

/** Routes served under /api. */
function apiRoutes({
  memberships,
  records,
  trees,
  imports,
  uploads,
  proposals,
  files,
  mediaStorage,
  importStarter,
  exportStore,
  clears,
  clearStarter: clearFunction,
  clones,
  cloneStarter,
  links,
  distinct,
  accounts: directory,
  signIns,
  names,
  history,
  mailer,
  site,
  getClaims,
  adminPageSize,
}: AppDependencies) {
  const auth = createAuth({ memberships, signIns, getClaims })
  // However an account is deleted, its display name goes first (ADR 0012).
  const accounts = forgettingNames(directory, names)
  // However a tree is cleared or deleted, files waiting for review go first.
  const clearStarter = discardingProposals(clearFunction, { imports, proposals })
  const api = new Hono<AuthEnv>()

  // Family data must never land in a browser's or a shared computer's cache (ADR 0009). The
  // web app keeps what it needs in memory and checks the graph's ETag itself.
  api.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  // CloudFront doesn't compress uncached responses, so the API does; the Lambda adapter sends
  // compressed bodies as base64.
  api.use('*', compress())

  // The only route open without signing in. Everything registered after the authenticate
  // middleware needs a valid access token, including routes that don't exist (401, not 404).
  api.get('/health', (c) => c.json({ status: 'ok' }))

  api.use('*', auth.authenticate)

  // The site admin's routes (ADR 0012): everything under /admin needs the admins group, before
  // any route runs, so a route added there can't miss the check.
  api.use('/admin/*', auth.requireAdmin)

  api.get('/me', async (c) => {
    const userId = c.var.userId
    const [trees, name] = await Promise.all([
      memberships.listTreesForUser(userId),
      names.getName(userId),
      // Members show as invited until their first sign-in (ADR 0012). Not worth failing for.
      memberships.recordFirstSignIn(userId).catch((error: unknown) => {
        const errorType = error instanceof Error ? error.name : 'unknown'
        console.warn(
          JSON.stringify({ level: 'warn', event: 'first_sign_in_not_recorded', errorType }),
        )
      }),
    ])
    trees.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
    // The admin is told so, for the menu; it adds nothing to their trees.
    const me: Me = {
      userId,
      trees,
      ...(c.var.isAdmin && { admin: true as const }),
      ...(name !== undefined && { name }),
    }
    return c.json(me)
  })

  // Your own display name, for you alone (#171).
  api.route('/', nameRoutes(names))

  // Deleting your own account acts only on the caller's own memberships (ADR 0012).
  api.route('/', accountRoutes({ memberships, trees, accounts, clears, starter: clearStarter }))

  // Creating a tree needs a tree owned already, which the route checks itself (ADR 0011).
  // Tree routes go under /trees/:treeId, each with auth.requireRole(<role>) (ADR 0009); only
  // following a deletion checks for itself, as its tree may have gone.
  api.route('/', treeRoutes({ trees, memberships, accounts, clears, starter: clearStarter }, auth))
  api.route('/', graphRoutes(records, auth))
  api.route('/', mediaRoutes(records, auth))
  api.route('/', fileRoutes({ files, storage: mediaStorage }, auth))
  api.route('/', recordRoutes(records, auth))
  api.route('/', changeRoutes({ records, history }, auth))
  api.route('/', duplicateRoutes({ records, distinct }, auth))
  api.route('/', historyRoutes({ records, history, files, memberships, names }, auth))
  api.route(
    '/',
    importRoutes({ records, imports, uploads, proposals, starter: importStarter }, auth),
  )
  api.route('/', clearRoutes({ trees, clears, starter: clearStarter }, auth))
  // Any member may clone a tree they can see, if they own one, which the route checks itself.
  api.route('/', cloneRoutes({ memberships, accounts, clones, starter: cloneStarter }, auth))
  api.route('/', exportRoutes({ records, trees, store: exportStore, history }, auth))
  api.route('/', linkRoutes(links, auth))
  api.route('/', memberRoutes({ memberships, accounts }, auth))
  api.route(
    '/',
    invitationRoutes(
      { memberships, accounts, trees, mailer, site },
      { prefix: '/trees/:treeId', guard: auth.requireRole('owner') },
    ),
  )
  api.route(
    '/',
    adminRoutes({
      memberships,
      accounts,
      trees,
      signIns,
      clears,
      starter: clearStarter,
      mailer,
      site,
      ...(adminPageSize !== undefined && { pageSize: adminPageSize }),
    }),
  )

  return api
}

/**
 * Builds the API. The same app runs in Lambda (see lambda.ts) and, later, as a local server,
 * so it must not read AWS-specific request details directly.
 */
export function createApp(dependencies: AppDependencies) {
  const app = new Hono()

  app.route('/api', apiRoutes(dependencies))

  app.notFound((c) => c.json({ error: 'not_found' }, 404))
  app.onError(handleError)

  return app
}

export type App = ReturnType<typeof createApp>
