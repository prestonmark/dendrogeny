import { RELATIVE_KINDS, recordIdSchema, type LeftOut } from '@dendrogeny/domain'
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router'
import { z } from 'zod'
import { GoodbyePage } from './account/GoodbyePage.tsx'
import { AdminGate } from './admin/AdminGate.tsx'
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
  /** The Hourglass (#156); Whole family, the usual view, is never written. */
  view: z.literal('hourglass').optional().catch(undefined),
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

/** Merging two people (#201): the other record, once chosen. */
export const mergeSearchSchema = z.object({ with: personParam })

/**
 * One photo or document (#239): where it was opened from, to go back there and on to the next.
 * That's a person's page, with the family or source on it that has the photo (#242), or the page
 * of them all.
 */
export const mediaSearchSchema = z.object({
  person: personParam,
  family: personParam,
  source: personParam,
  from: z.literal('all').optional().catch(undefined),
})

export type MediaSearch = z.infer<typeof mediaSearchSchema>

/** A person's main photo (#240): the photo to crop it from, once chosen. */
export const mainPhotoSearchSchema = z.object({ photo: personParam })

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

/** The getting-started guide (#126): public, so the invitation email can link to it. */
const helpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/help',
  component: lazyRouteComponent(() => import('./help/HelpPage.tsx'), 'HelpPage'),
})

/** Who built the site and why (#179): public, like Help and Privacy. */
const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: lazyRouteComponent(() => import('./about/AboutPage.tsx'), 'AboutPage'),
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

/**
 * The site admin's area (ADR 0012, #125). Anyone else finds nothing here, and never downloads
 * its pages, which load only when opened (ADR 0010). The API refuses them anyway.
 */
const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/admin',
  component: AdminGate,
})

/** There's no admin home page: the Admin menu leads to each page, and /admin opens Users (#172). */
const adminHomeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  beforeLoad: () => {
    // The router's way to send the browser elsewhere is to throw what redirect() makes.
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    throw redirect({ to: '/admin/users', replace: true })
  },
})

const adminUsersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'users',
  component: lazyRouteComponent(() => import('./admin/UsersPage.tsx'), 'UsersPage'),
})

const adminUserRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'users/$userId',
  component: lazyRouteComponent(() => import('./admin/UserPage.tsx'), 'UserPage'),
})

const adminTreesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'trees',
  component: lazyRouteComponent(() => import('./admin/TreesPage.tsx'), 'TreesPage'),
})

const adminCreateTreeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'trees/new',
  component: lazyRouteComponent(
    () => import('./admin/AdminCreateTreePage.tsx'),
    'AdminCreateTreePage',
  ),
})

const adminTreeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'trees/$treeId',
  component: lazyRouteComponent(() => import('./admin/AdminTreePage.tsx'), 'AdminTreePage'),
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

const addPhotosRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/photos/new',
  // Only editors and owners use it, so it loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./photos/AddPhotosPage.tsx'), 'AddPhotosPage'),
})

const mainPhotoRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/main-photo',
  validateSearch: mainPhotoSearchSchema,
  component: lazyRouteComponent(() => import('./photos/MainPhotoPage.tsx'), 'MainPhotoPage'),
})

const allPhotosRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'media',
  // Loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./photos/AllPhotosPage.tsx'), 'AllPhotosPage'),
})

const addTreePhotosRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'media/new',
  component: lazyRouteComponent(() => import('./photos/AddPhotosPage.tsx'), 'AddTreePhotosPage'),
})

const photoRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'media/$mediaId',
  validateSearch: mediaSearchSchema,
  // Loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./photos/PhotoPage.tsx'), 'PhotoPage'),
})

const editPhotoRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'media/$mediaId/edit',
  validateSearch: mediaSearchSchema,
  component: lazyRouteComponent(() => import('./photos/EditPhotoPage.tsx'), 'EditPhotoPage'),
})

const mergeRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/merge',
  validateSearch: mergeSearchSchema,
  component: lazyRouteComponent(() => import('./people/MergePage.tsx'), 'MergePage'),
})

const duplicatesRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'duplicates',
  // Only editors and owners use it, so it loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./duplicates/DuplicatesPage.tsx'), 'DuplicatesPage'),
})

const personHistoryRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'people/$personId/history',
  // Loads only when opened (ADR 0010).
  component: lazyRouteComponent(
    () => import('./history/PersonHistoryPage.tsx'),
    'PersonHistoryPage',
  ),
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

const reviewImportRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'imports/$importId',
  // Loads only when opened, by an owner (ADR 0010).
  component: lazyRouteComponent(() => import('./imports/ReviewImportPage.tsx'), 'ReviewImportPage'),
})

const downloadRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'download',
  // Loads only when opened, so browsing doesn't download it (ADR 0010).
  component: lazyRouteComponent(() => import('./download/DownloadPage.tsx'), 'DownloadPage'),
})

const cloneRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'clone',
  // Loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./trees/ClonePage.tsx'), 'ClonePage'),
})

const historyRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'history',
  // Loads only when opened (ADR 0010).
  component: lazyRouteComponent(
    () => import('./history/RecentChangesPage.tsx'),
    'RecentChangesPage',
  ),
})

const historyEntryRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'history/$entryId',
  component: lazyRouteComponent(() => import('./history/EntryPage.tsx'), 'EntryPage'),
})

const membersRoute = createRoute({
  getParentRoute: () => treeRoute,
  path: 'members',
  // Only owners use it, so it loads only when opened (ADR 0010).
  component: lazyRouteComponent(() => import('./members/MembersPage.tsx'), 'MembersPage'),
})

const routeTree = rootRoute.addChildren([
  privacyRoute,
  helpRoute,
  aboutRoute,
  goodbyeRoute,
  appRoute.addChildren([
    callbackRoute,
    treeListRoute,
    createTreeRoute,
    accountRoute,
    adminRoute.addChildren([
      adminHomeRoute,
      adminUsersRoute,
      adminUserRoute,
      adminTreesRoute,
      adminCreateTreeRoute,
      adminTreeRoute,
    ]),
    treeRoute.addChildren([
      treePageRoute,
      addPersonRoute,
      personRoute,
      editPersonRoute,
      familyLinksRoute,
      addPhotosRoute,
      mainPhotoRoute,
      allPhotosRoute,
      addTreePhotosRoute,
      photoRoute,
      editPhotoRoute,
      mergeRoute,
      duplicatesRoute,
      relationshipRoute,
      manageRoute,
      reviewImportRoute,
      membersRoute,
      downloadRoute,
      cloneRoute,
      historyRoute,
      historyEntryRoute,
      personHistoryRoute,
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
    /** What was copied into the tree just cloned, for the tree page's notice (#219). */
    clonedTree?: { people: number; families: number; sources: number }
    /** The name of the tree just left, for the tree list's notice (#119). */
    leftTreeName?: string
    /** The person just edited, for their page's notice (#90). */
    savedPersonId?: string
    /** What was just added to a person, or to the tree (#242), for that page's notice (#238). */
    addedPhotos?: { personId?: string; photos: number; documents: number }
    /** What was just done to a person's main photo, for their page's notice (#240). */
    mainPhoto?: { personId: string; change: 'saved' | 'removed' }
    /** The photo or document just edited, for its page's notice (#239). */
    savedMediaId?: string
    /** What was just deleted from a person's photos, or the tree's, for that page's notice. */
    deletedMedia?: { personId?: string; isPhoto: boolean; entryId?: string }
    /** What a change just undone came back without, for the new change's page (#243). */
    leftOut?: LeftOut & { entryId: string }
    /** The person two were just merged into, for their page's notice (#201). */
    merged?: { personId: string; entryId?: string }
    /** The name of the person just deleted, for the tree page's notice (#90). */
    deletedPersonName?: string
    /** The account the admin just deleted, for the users list's notice (#125). */
    deletedAccount?: { email?: string }
    /** The tree the admin just created, for its page's notice (#125). */
    createdTree?: { name: string; ownerEmail: string }
  }
}
