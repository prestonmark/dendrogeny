import { RELATIVE_KINDS, recordIdSchema } from '@dendrogeny/domain'
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  type RouterHistory,
} from '@tanstack/react-router'
import { z } from 'zod'
import { GoodbyePage } from './account/GoodbyePage.tsx'
import { ManagePage } from './manage/ManagePage.tsx'
import { PersonPage } from './people/PersonPage.tsx'
import { PrivacyPolicy } from './PrivacyPolicy.tsx'
import { RelationshipPage } from './relationship/RelationshipPage.tsx'
import { NotFound } from './shell/NotFound.tsx'
import { usePageTitle } from './shell/page.tsx'
import { useServices } from './shell/services.tsx'
import { SignInGate } from './shell/SignInGate.tsx'
import { TreeLayout } from './trees/TreeLayout.tsx'
import { TreeListPage } from './trees/TreeListPage.tsx'
import { TreePage } from './trees/TreePage.tsx'

// Routes are defined in code (ADR 0010). Search parameters that can't be read fall back to
// their defaults, so an old or mistyped address still opens its page.

const personParam = recordIdSchema.optional().catch(undefined)

export const treeSearchSchema = z.object({
  /** The person the tree is centered on. */
  person: personParam,
  /** Generations shown above and below them (#85). */
  up: z.number().int().min(1).max(10).optional().catch(undefined),
  down: z.number().int().min(0).max(10).optional().catch(undefined),
})

/** The tree page's search parameters, once read. */
export type TreeSearch = z.infer<typeof treeSearchSchema>

/** Adding a relative (#91): of whom, what kind, and which family the tree view chose. */
export const addPersonSearchSchema = z.object({
  of: personParam,
  as: z.enum(RELATIVE_KINDS).optional().catch(undefined),
  family: personParam,
})

export const relationshipSearchSchema = z.object({ a: personParam, b: personParam })

function PrivacyPage() {
  const { siteName, contactEmail } = useServices()
  usePageTitle('Privacy')
  return <PrivacyPolicy siteName={siteName} contactEmail={contactEmail} />
}

const rootRoute = createRootRoute({ component: Outlet })

const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: PrivacyPage,
})

/** After deleting an account (#121): public, since they're signed out. */
const goodbyeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/goodbye',
  component: GoodbyePage,
})

/** Everything under here waits for sign-in. */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: '_app', component: SignInGate })

/** The sign-in gate finishes sign-in here, then moves on. */
const callbackRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/auth/callback',
  component: () => null,
})

const treeListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  component: TreeListPage,
})

const createTreeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/trees/new',
  component: lazyRouteComponent(() => import('./trees/CreateTreePage.tsx'), 'CreateTreePage'),
})

const accountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/account',
  // Rarely opened, so it loads only when it is (ADR 0010).
  component: lazyRouteComponent(() => import('./account/AccountPage.tsx'), 'AccountPage'),
})

const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/admin',
  // Only the site's admin uses it, so it loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./admin/AdminPage.tsx'), 'AdminPage'),
})

const treeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/trees/$treeId',
  component: TreeLayout,
})

const treePageRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: '/',
  validateSearch: treeSearchSchema,
  component: TreePage,
})

const addPersonRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/new',
  validateSearch: addPersonSearchSchema,
  // Editing forms load only when opened, so browsing doesn't download them (ADR 0010).
  component: lazyRouteComponent(() => import('./people/AddPersonPage.tsx'), 'AddPersonPage'),
})

const personRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId',
  component: PersonPage,
})

const editPersonRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/edit',
  component: lazyRouteComponent(() => import('./people/EditPersonPage.tsx'), 'EditPersonPage'),
})

const familyLinksRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/family',
  component: lazyRouteComponent(() => import('./people/FamilyLinksPage.tsx'), 'FamilyLinksPage'),
})

const relationshipRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'relationship',
  validateSearch: relationshipSearchSchema,
  component: RelationshipPage,
})

const manageRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'manage',
  component: ManagePage,
})

const membersRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'members',
  // Only owners use it, so it loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./members/MembersPage.tsx'), 'MembersPage'),
})

const routeTree = rootRoute.addChildren([
  privacyRoute,
  goodbyeRoute,
  appRoute.addChildren([
    callbackRoute,
    treeListRoute,
    createTreeRoute,
    accountRoute,
    adminRoute,
    treeRoute.addChildren([
      treePageRoute,
      addPersonRoute,
      personRoute,
      editPersonRoute,
      familyLinksRoute,
      relationshipRoute,
      manageRoute,
      membersRoute,
    ]),
  ]),
])

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    ...(history && { history }),
    defaultNotFoundComponent: NotFound,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
  /** Kept with a history entry, not in its address. */
  interface HistoryState {
    /** The person just added, for the tree page's notice (#89). */
    addedPersonId?: string
    /** The name of the tree just deleted, for the tree list's notice (#109). */
    deletedTreeName?: string
    /** The name of the tree just left, for the tree list's notice (#119). */
    leftTreeName?: string
    /** The person just edited, for their page's notice (#90). */
    savedPersonId?: string
    /** The name of the person just deleted, for the tree page's notice (#90). */
    deletedPersonName?: string
  }
}
