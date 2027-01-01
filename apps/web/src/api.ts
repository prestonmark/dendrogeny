import {
  accountDeletionPlanSchema,
  adminTreeDetailSchema,
  adminTreeListSchema,
  adminTreeSchema,
  adminUserListSchema,
  adminUserSchema,
  changesResponseSchema,
  checkedFileSchema,
  clearJobSchema,
  cloneJobSchema,
  conflictSchema,
  currentImportResponseSchema,
  exportResponseSchema,
  importJobSchema,
  importProposalSchema,
  familySchema,
  fileLinksResponseSchema,
  historyEntryDetailSchema,
  historyPageSchema,
  recordHistoryPageSchema,
  mediaListSchema,
  mediaSchema,
  memberListSchema,
  memberSchema,
  displayNameSchema,
  distinctPeopleSchema,
  duplicatesResponseSchema,
  meSchema,
  personLinkSchema,
  personSchema,
  renamedTreeSchema,
  sourceListSchema,
  sourceSchema,
  startedCloneSchema,
  startFileUploadResponseSchema,
  startImportResponseSchema,
  treeSummarySchema,
  type CheckedFileDetails,
  type StartFileUploadRequest,
  type StartFileUploadResponse,
  type AccountDeletionPlan,
  type AccountDeletionRequest,
  type AdminTree,
  type AdminTreeDetail,
  type AdminTreeList,
  type AdminTreeRequest,
  type AdminUser,
  type AdminUserList,
  type ApplyImportRequest,
  type Change,
  type ChangeAbout,
  type ChangesResponse,
  type ClearJob,
  type CloneJob,
  type Conflict,
  type CurrentImportResponse,
  type ExportResponse,
  type Family,
  type FileLinksRequest,
  type FileLinksResponse,
  type HistoryEntryDetail,
  type HistoryPage,
  type RecordHistoryPage,
  type RecordType,
  type ImportJob,
  type ImportProposal,
  type ImportUpload,
  type InvitationRequest,
  type DisplayName,
  type DuplicatesResponse,
  type Me,
  type Media,
  type MediaList,
  type Member,
  type Person,
  type PersonLink,
  type RenamedTree,
  type Role,
  type Source,
  type SourceList,
  type StartedClone,
  type StartImportResponse,
  type TreeSummary,
  treeGraphSchema,
  type TreeGraph,
} from '@dendrogeny/domain'
import { z } from 'zod'

/**
 * A failed API call. status is 0 when the response wasn't what the API should send. code is
 * the API's error code, such as tree_not_empty, when it gave one.
 */
export class ApiError extends Error {
  override name = 'ApiError'
  readonly status: number
  readonly code: string | undefined
  /** For `conflict`: each record that stopped the change. */
  readonly conflicts: readonly Conflict[]

  constructor(status: number, message: string, code?: string, conflicts: readonly Conflict[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.conflicts = conflicts
  }
}

export interface Api {
  fetchMe(accessToken: string): Promise<Me>
  /**
   * The tree's graph. Given the copy the caller has, it asks whether that is still current
   * and returns the same copy when the API answers 304 (ADR 0009).
   */
  fetchGraph(accessToken: string, treeId: string, known?: TreeGraph): Promise<TreeGraph>
  /** Starts an import with the file's size, for an upload link: merged into a tree with data. */
  startImport(
    accessToken: string,
    treeId: string,
    size: number,
    options?: { merge: true },
  ): Promise<StartImportResponse>
  /** Uploads a file straight to storage with the link startImport or startFileUpload gave. */
  uploadToStorage(
    upload: ImportUpload,
    file: Blob,
    /** Told how many of the file's bytes have been sent, from time to time. */
    onProgress?: (sent: number) => void,
  ): Promise<void>
  /** Starts a photo's or PDF's upload, for a link for each version of it (ADR 0015). */
  startFileUpload(
    accessToken: string,
    treeId: string,
    request: StartFileUploadRequest,
  ): Promise<StartFileUploadResponse>
  /** Has what was uploaded checked, and kept if it may be. */
  checkFile(accessToken: string, treeId: string, fileId: string): Promise<CheckedFileDetails>
  /** One photo's or document's whole record, with its notes. */
  fetchMediaRecord(accessToken: string, treeId: string, mediaId: string): Promise<Media>
  /** Downloads a file with a link fetchFileLinks gave. */
  downloadFile(url: string): Promise<Blob>
  /** Every photo and document in the tree. As fetchGraph, asks whether a copy is still current. */
  fetchMedia(accessToken: string, treeId: string, known?: MediaList): Promise<MediaList>
  /** Links to view up to 100 files, for 15 minutes. Leaves out any the tree doesn't have. */
  fetchFileLinks(
    accessToken: string,
    treeId: string,
    files: FileLinksRequest['files'],
  ): Promise<FileLinksResponse>
  fetchImport(accessToken: string, treeId: string, importId: string): Promise<ImportJob>
  /** The merged import under way in the tree, if there is one. */
  fetchCurrentImport(accessToken: string, treeId: string): Promise<CurrentImportResponse>
  /** What a merged import proposes, from the link its job gives. */
  fetchProposal(url: string): Promise<ImportProposal>
  /** Applies the matches the owner accepted. */
  applyImport(
    accessToken: string,
    treeId: string,
    importId: string,
    request: ApplyImportRequest,
  ): Promise<ImportJob>
  /** Compares a merged import's file with the tree again. */
  rematchImport(accessToken: string, treeId: string, importId: string): Promise<ImportJob>
  /** Writes an export and returns its download link. */
  startExport(accessToken: string, treeId: string): Promise<ExportResponse>
  /** Starts clearing the tree, confirmed with its exact name. */
  startClear(accessToken: string, treeId: string, confirm: string): Promise<ClearJob>
  fetchClear(accessToken: string, treeId: string, clearId: string): Promise<ClearJob>
  /** Starts copying the tree into a new one with the name given (#219). */
  startClone(accessToken: string, treeId: string, name: string): Promise<StartedClone>
  /** A clone's state. The tree is the new one, which the job belongs to. */
  fetchClone(accessToken: string, treeId: string, cloneId: string): Promise<CloneJob>
  /** People who may have been entered twice, most likely first. Editors and owners (#201). */
  fetchDuplicates(accessToken: string, treeId: string): Promise<DuplicatesResponse>
  /** Says two people aren't the same person, so they aren't suggested again. */
  markDistinct(
    accessToken: string,
    treeId: string,
    people: readonly [string, string],
  ): Promise<void>
  /** One page of the tree's history, newest first; the next with the cursor it gave (#197). */
  fetchHistory(accessToken: string, treeId: string, cursor?: string): Promise<HistoryPage>
  /** One entry, with each record's copies. */
  fetchHistoryEntry(
    accessToken: string,
    treeId: string,
    entryId: string,
  ): Promise<HistoryEntryDetail>
  /** One page of a person's changes, newest first, each with their copies (#214). */
  fetchPersonHistory(
    accessToken: string,
    treeId: string,
    personId: string,
    cursor?: string,
  ): Promise<RecordHistoryPage>
  /** A source's changes, for one no longer in the tree (#198). */
  fetchSourceHistory(
    accessToken: string,
    treeId: string,
    sourceId: string,
  ): Promise<RecordHistoryPage>
  /** A photo or document's changes, for one no longer in the tree (#243). */
  fetchMediaHistory(
    accessToken: string,
    treeId: string,
    mediaId: string,
  ): Promise<RecordHistoryPage>
  /** Removes every copy the history keeps of one record. Owners only (#211). */
  removeRecordHistory(
    accessToken: string,
    treeId: string,
    type: RecordType,
    id: string,
  ): Promise<void>
  /** One full record, with notes, citations and raw GEDCOM. */
  fetchPerson(accessToken: string, treeId: string, personId: string): Promise<Person>
  fetchFamily(accessToken: string, treeId: string, familyId: string): Promise<Family>
  fetchSource(accessToken: string, treeId: string, sourceId: string): Promise<Source>
  /** Every source in the tree, by title, to choose from (#242). */
  fetchSources(accessToken: string, treeId: string): Promise<SourceList>
  /** Links the caller to their own person in the tree ("This is me"), or unlinks with null. */
  setMyPerson(accessToken: string, treeId: string, personId: string | null): Promise<PersonLink>
  /** Sets the tree's home person, or clears it with null. Owners only. */
  setHomePerson(accessToken: string, treeId: string, personId: string | null): Promise<PersonLink>
  /** Creates a tree owned by the caller, who must own one already (ADR 0011). */
  createTree(accessToken: string, name: string): Promise<TreeSummary>
  /** Renames the tree. Owners only (#120). */
  renameTree(accessToken: string, treeId: string, name: string): Promise<RenamedTree>
  /** Sets your own display name as typed, or clears it with an empty one (#171). */
  setDisplayName(accessToken: string, name: string): Promise<DisplayName>
  /** Starts deleting the tree, confirmed with its exact name. */
  startDeletion(accessToken: string, treeId: string, confirm: string): Promise<ClearJob>
  /** Follows a deletion, which the person who started it may do after the tree has gone. */
  fetchDeletion(accessToken: string, treeId: string, deletionId: string): Promise<ClearJob>
  /**
   * Creates, updates and deletes records, all together or not at all (ADR 0009). `about` says
   * what they undo or restore (#198), or merge (#201).
   */
  saveChanges(
    accessToken: string,
    treeId: string,
    changes: Change[],
    about?: ChangeAbout,
  ): Promise<ChangesResponse>
  /** The tree's members, with emails, roles and statuses. Owners only (ADR 0012). */
  fetchMembers(accessToken: string, treeId: string): Promise<Member[]>
  /**
   * Invites someone by email. A failed email is ApiError `email_failed`, with them added. The
   * member calls go through the owner's routes, or with `'admin'` the admin's (#125).
   */
  inviteMember(
    accessToken: string,
    treeId: string,
    invite: InvitationRequest,
    scope?: MemberScope,
  ): Promise<Member>
  /** Sends the invitation again to a member who hasn't signed in yet. */
  resendInvitation(
    accessToken: string,
    treeId: string,
    userId: string,
    scope?: MemberScope,
  ): Promise<Member>
  changeRole(
    accessToken: string,
    treeId: string,
    userId: string,
    role: Role,
    scope?: MemberScope,
  ): Promise<Member>
  /** Removes a member; their account goes too when they're in no other tree. */
  removeMember(
    accessToken: string,
    treeId: string,
    userId: string,
    scope?: MemberScope,
  ): Promise<void>
  /** The caller leaves the tree; their account goes too when they're in no other tree. */
  leaveTree(accessToken: string, treeId: string): Promise<void>
  /** What deleting the caller's account would do to each of their trees (#121). */
  fetchAccountDeletion(accessToken: string): Promise<AccountDeletionPlan>
  /** Deletes the caller's account, with the exact names of the trees that go with it. */
  deleteAccount(accessToken: string, trees: AccountDeletionRequest['trees']): Promise<void>

  // The site admin's calls (ADR 0012, #125).
  /** One page of accounts; the next page with the cursor the last one gave. */
  fetchAdminUsers(accessToken: string, cursor?: string): Promise<AdminUserList>
  fetchAdminUser(accessToken: string, userId: string): Promise<AdminUser>
  /** One page of trees; the next page with the cursor the last one gave. */
  fetchAdminTrees(accessToken: string, cursor?: string): Promise<AdminTreeList>
  fetchAdminTree(accessToken: string, treeId: string): Promise<AdminTreeDetail>
  /** A tree for an owner by email, who is invited. A failed email is ApiError `email_failed`. */
  createAdminTree(accessToken: string, request: AdminTreeRequest): Promise<AdminTree>
  setSignIn(accessToken: string, userId: string, enabled: boolean): Promise<AdminUser>
  fetchUserDeletion(accessToken: string, userId: string): Promise<AccountDeletionPlan>
  deleteUser(
    accessToken: string,
    userId: string,
    trees: AccountDeletionRequest['trees'],
  ): Promise<void>
  startAdminTreeDeletion(accessToken: string, treeId: string, confirm: string): Promise<ClearJob>
}

/** Whose routes a member call goes through: a tree owner's, or the site admin's. */
export type MemberScope = 'owner' | 'admin'

const errorBodySchema = z.object({
  error: z.string(),
  conflicts: z.array(conflictSchema).optional().catch(undefined),
})

/** The API's error code from a failed response, if it sent one, and any conflicts with it. */
async function errorBody(response: Response): Promise<z.infer<typeof errorBodySchema> | undefined> {
  try {
    const parsed = errorBodySchema.safeParse(await response.json())
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

/** The path segment for each type of record (ADR 0009). */
const COLLECTIONS: Record<RecordType, string> = {
  person: 'people',
  family: 'families',
  source: 'sources',
  media: 'media',
}

function treePath(treeId: string, rest: string) {
  return `/api/trees/${encodeURIComponent(treeId)}/${rest}`
}

/** A member route under the owner's tree routes, or the admin's. */
function memberPath(scope: MemberScope, treeId: string, rest: string) {
  const prefix = scope === 'admin' ? '/api/admin/trees' : '/api/trees'
  return `${prefix}/${encodeURIComponent(treeId)}/${rest}`
}

/** A list's address, with the cursor for the page after the first. */
function pagePath(path: string, cursor: string | undefined) {
  return cursor === undefined ? path : `${path}?cursor=${encodeURIComponent(cursor)}`
}

const adminUserPath = (userId: string, rest = '') =>
  `/api/admin/users/${encodeURIComponent(userId)}${rest}`

/** Sends a form, saying how much of it has gone, which fetch can't. */
function sendForm(
  request: XMLHttpRequest,
  url: string,
  form: FormData,
  onProgress: (sent: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    request.upload.addEventListener('progress', ({ lengthComputable, loaded, total }) => {
      if (lengthComputable) onProgress(loaded, total)
    })
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) resolve()
      else reject(new ApiError(request.status, `Upload: ${String(request.status)}`))
    })
    for (const lost of ['error', 'abort', 'timeout']) {
      request.addEventListener(lost, () => {
        reject(new ApiError(0, 'Upload: connection lost'))
      })
    }
    request.open('POST', url)
    request.send(form)
  })
}

export function createApi(
  fetchFn: typeof fetch = (...args) => fetch(...args),
  createRequest: () => XMLHttpRequest = () => new XMLHttpRequest(),
): Api {
  /** Calls the API and checks the answer against the schema. Never logs bodies. */
  async function call<T>(
    path: string,
    accessToken: string,
    schema: z.ZodType<T>,
    options: {
      method?: 'POST' | 'PUT' | 'DELETE'
      body?: unknown
      ifNoneMatch?: string
      known?: T
    } = {},
  ): Promise<T> {
    const method = options.method ?? 'GET'
    const label = `${method} ${path}`
    const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` }
    if (options.ifNoneMatch !== undefined) headers['If-None-Match'] = options.ifNoneMatch
    const init: RequestInit =
      options.body === undefined
        ? { headers }
        : {
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(options.body),
          }
    const response = await fetchFn(path, options.method ? { method, ...init } : init)
    if (response.status === 304 && options.known !== undefined) return options.known
    if (!response.ok) {
      const body = await errorBody(response)
      throw new ApiError(
        response.status,
        `${label}: ${String(response.status)}`,
        body?.error,
        body?.conflicts,
      )
    }
    // A 204 has no body: the schema says whether that's the answer expected.
    const body: unknown = response.status === 204 ? undefined : await response.json()
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new ApiError(0, `${label}: unexpected response`)
    return parsed.data
  }

  return {
    fetchMe: (accessToken) => call('/api/me', accessToken, meSchema),

    fetchGraph: (accessToken, treeId, known) =>
      call(treePath(treeId, 'graph'), accessToken, treeGraphSchema, {
        // The graph's ETag is its tree version (ADR 0009).
        ...(known && { ifNoneMatch: `W/"${String(known.treeVersion)}"`, known }),
      }),

    startImport: (accessToken, treeId, size, options) =>
      call(treePath(treeId, 'imports'), accessToken, startImportResponseSchema, {
        method: 'POST',
        body: { size, ...options },
      }),

    async uploadToStorage(upload, file, onProgress) {
      // A presigned POST: the policy's fields first, the file last. Never the access token.
      const form = new FormData()
      for (const [name, value] of Object.entries(upload.fields)) form.append(name, value)
      form.append('file', file)
      if (onProgress) {
        await sendForm(createRequest(), upload.url, form, (sent, total) => {
          // The file is the end of the form, after the fields.
          onProgress(Math.max(0, file.size - (total - sent)))
        })
        onProgress(file.size)
        return
      }
      const response = await fetchFn(upload.url, { method: 'POST', body: form })
      if (!response.ok) {
        throw new ApiError(response.status, `Upload: ${String(response.status)}`)
      }
    },

    startFileUpload: (accessToken, treeId, request) =>
      call(treePath(treeId, 'files'), accessToken, startFileUploadResponseSchema, {
        method: 'POST',
        body: request,
      }),

    checkFile: (accessToken, treeId, fileId) =>
      call(
        treePath(treeId, `files/${encodeURIComponent(fileId)}/check`),
        accessToken,
        checkedFileSchema,
        { method: 'POST' },
      ),

    fetchMediaRecord: (accessToken, treeId, mediaId) =>
      call(treePath(treeId, `media/${encodeURIComponent(mediaId)}`), accessToken, mediaSchema),

    async downloadFile(url) {
      // Straight from storage. Never the access token.
      const response = await fetchFn(url)
      if (!response.ok) {
        throw new ApiError(response.status, `Download: ${String(response.status)}`)
      }
      return response.blob()
    },

    fetchMedia: (accessToken, treeId, known) =>
      call(treePath(treeId, 'media'), accessToken, mediaListSchema, {
        // As the graph's, its ETag is the tree version.
        ...(known && { ifNoneMatch: `W/"${String(known.treeVersion)}"`, known }),
      }),

    fetchFileLinks: (accessToken, treeId, files) =>
      call(treePath(treeId, 'file-links'), accessToken, fileLinksResponseSchema, {
        method: 'POST',
        body: { files },
      }),

    fetchImport: (accessToken, treeId, importId) =>
      call(
        treePath(treeId, `imports/${encodeURIComponent(importId)}`),
        accessToken,
        importJobSchema,
      ),

    fetchCurrentImport: (accessToken, treeId) =>
      call(treePath(treeId, 'imports'), accessToken, currentImportResponseSchema),

    async fetchProposal(url) {
      // A presigned link: never the access token, and never the link in an error.
      const response = await fetchFn(url)
      if (!response.ok) {
        throw new ApiError(response.status, `Proposal: ${String(response.status)}`)
      }
      const parsed = importProposalSchema.safeParse(await response.json())
      if (!parsed.success) throw new ApiError(0, 'Proposal: unexpected response')
      return parsed.data
    },

    applyImport: (accessToken, treeId, importId, request) =>
      call(
        treePath(treeId, `imports/${encodeURIComponent(importId)}/apply`),
        accessToken,
        importJobSchema,
        { method: 'POST', body: request },
      ),

    rematchImport: (accessToken, treeId, importId) =>
      call(
        treePath(treeId, `imports/${encodeURIComponent(importId)}/rematch`),
        accessToken,
        importJobSchema,
        { method: 'POST' },
      ),

    startExport: (accessToken, treeId) =>
      call(treePath(treeId, 'exports'), accessToken, exportResponseSchema, { method: 'POST' }),

    startClear: (accessToken, treeId, confirm) =>
      call(treePath(treeId, 'clears'), accessToken, clearJobSchema, {
        method: 'POST',
        body: { confirm },
      }),

    fetchClear: (accessToken, treeId, clearId) =>
      call(treePath(treeId, `clears/${encodeURIComponent(clearId)}`), accessToken, clearJobSchema),

    startClone: (accessToken, treeId, name) =>
      call(treePath(treeId, 'clones'), accessToken, startedCloneSchema, {
        method: 'POST',
        body: { name },
      }),

    fetchClone: (accessToken, treeId, cloneId) =>
      call(treePath(treeId, `clones/${encodeURIComponent(cloneId)}`), accessToken, cloneJobSchema),

    fetchDuplicates: (accessToken, treeId) =>
      call(treePath(treeId, 'duplicates'), accessToken, duplicatesResponseSchema),

    markDistinct: async (accessToken, treeId, people) => {
      await call(treePath(treeId, 'distinct-people'), accessToken, distinctPeopleSchema, {
        method: 'POST',
        body: { people },
      })
    },

    fetchHistory: (accessToken, treeId, cursor) =>
      call(pagePath(treePath(treeId, 'history'), cursor), accessToken, historyPageSchema),

    fetchHistoryEntry: (accessToken, treeId, entryId) =>
      call(
        treePath(treeId, `history/${encodeURIComponent(entryId)}`),
        accessToken,
        historyEntryDetailSchema,
      ),

    fetchPersonHistory: (accessToken, treeId, personId, cursor) =>
      call(
        pagePath(treePath(treeId, `people/${encodeURIComponent(personId)}/history`), cursor),
        accessToken,
        recordHistoryPageSchema,
      ),

    fetchSourceHistory: (accessToken, treeId, sourceId) =>
      call(
        treePath(treeId, `sources/${encodeURIComponent(sourceId)}/history`),
        accessToken,
        recordHistoryPageSchema,
      ),

    fetchMediaHistory: (accessToken, treeId, mediaId) =>
      call(
        treePath(treeId, `media/${encodeURIComponent(mediaId)}/history`),
        accessToken,
        recordHistoryPageSchema,
      ),

    removeRecordHistory: (accessToken, treeId, type, id) =>
      call(
        treePath(treeId, `${COLLECTIONS[type]}/${encodeURIComponent(id)}/history`),
        accessToken,
        z.undefined(),
        { method: 'DELETE' },
      ),

    fetchPerson: (accessToken, treeId, personId) =>
      call(treePath(treeId, `people/${encodeURIComponent(personId)}`), accessToken, personSchema),

    fetchFamily: (accessToken, treeId, familyId) =>
      call(treePath(treeId, `families/${encodeURIComponent(familyId)}`), accessToken, familySchema),

    fetchSource: (accessToken, treeId, sourceId) =>
      call(treePath(treeId, `sources/${encodeURIComponent(sourceId)}`), accessToken, sourceSchema),

    fetchSources: (accessToken, treeId) =>
      call(treePath(treeId, 'sources'), accessToken, sourceListSchema),

    setMyPerson: (accessToken, treeId, personId) =>
      call(treePath(treeId, 'my-person'), accessToken, personLinkSchema, {
        method: 'PUT',
        body: { personId },
      }),

    setHomePerson: (accessToken, treeId, personId) =>
      call(treePath(treeId, 'home-person'), accessToken, personLinkSchema, {
        method: 'PUT',
        body: { personId },
      }),

    createTree: (accessToken, name) =>
      call('/api/trees', accessToken, treeSummarySchema, { method: 'POST', body: { name } }),

    renameTree: (accessToken, treeId, name) =>
      call(treePath(treeId, 'name'), accessToken, renamedTreeSchema, {
        method: 'PUT',
        body: { name },
      }),

    setDisplayName: (accessToken, name) =>
      call('/api/me/name', accessToken, displayNameSchema, { method: 'PUT', body: { name } }),

    startDeletion: (accessToken, treeId, confirm) =>
      call(treePath(treeId, 'deletions'), accessToken, clearJobSchema, {
        method: 'POST',
        body: { confirm },
      }),

    fetchDeletion: (accessToken, treeId, deletionId) =>
      call(
        treePath(treeId, `deletions/${encodeURIComponent(deletionId)}`),
        accessToken,
        clearJobSchema,
      ),

    saveChanges: (accessToken, treeId, changes, about) =>
      call(treePath(treeId, 'changes'), accessToken, changesResponseSchema, {
        method: 'POST',
        body: { changes, ...(about && { about }) },
      }),

    fetchMembers: async (accessToken, treeId) =>
      (await call(treePath(treeId, 'members'), accessToken, memberListSchema)).members,

    inviteMember: (accessToken, treeId, invite, scope = 'owner') =>
      call(memberPath(scope, treeId, 'invitations'), accessToken, memberSchema, {
        method: 'POST',
        body: invite,
      }),

    resendInvitation: (accessToken, treeId, userId, scope = 'owner') =>
      call(
        memberPath(scope, treeId, `members/${encodeURIComponent(userId)}/invitation`),
        accessToken,
        memberSchema,
        { method: 'POST' },
      ),

    changeRole: (accessToken, treeId, userId, role, scope = 'owner') =>
      call(
        memberPath(scope, treeId, `members/${encodeURIComponent(userId)}/role`),
        accessToken,
        memberSchema,
        { method: 'PUT', body: { role } },
      ),

    removeMember: (accessToken, treeId, userId, scope = 'owner') =>
      call(
        memberPath(scope, treeId, `members/${encodeURIComponent(userId)}`),
        accessToken,
        z.undefined(),
        { method: 'DELETE' },
      ),

    leaveTree: (accessToken, treeId) =>
      call(treePath(treeId, 'membership'), accessToken, z.undefined(), { method: 'DELETE' }),

    fetchAccountDeletion: (accessToken) =>
      call('/api/me/deletion', accessToken, accountDeletionPlanSchema),

    deleteAccount: (accessToken, trees) =>
      call('/api/me/deletion', accessToken, z.undefined(), { method: 'POST', body: { trees } }),

    fetchAdminUsers: (accessToken, cursor) =>
      call(pagePath('/api/admin/users', cursor), accessToken, adminUserListSchema),

    fetchAdminUser: (accessToken, userId) =>
      call(adminUserPath(userId), accessToken, adminUserSchema),

    fetchAdminTrees: (accessToken, cursor) =>
      call(pagePath('/api/admin/trees', cursor), accessToken, adminTreeListSchema),

    fetchAdminTree: (accessToken, treeId) =>
      call(`/api/admin/trees/${encodeURIComponent(treeId)}`, accessToken, adminTreeDetailSchema),

    createAdminTree: (accessToken, request) =>
      call('/api/admin/trees', accessToken, adminTreeSchema, { method: 'POST', body: request }),

    setSignIn: (accessToken, userId, enabled) =>
      call(adminUserPath(userId, '/sign-in'), accessToken, adminUserSchema, {
        method: 'PUT',
        body: { enabled },
      }),

    fetchUserDeletion: (accessToken, userId) =>
      call(adminUserPath(userId, '/deletion'), accessToken, accountDeletionPlanSchema),

    deleteUser: (accessToken, userId, trees) =>
      call(adminUserPath(userId, '/deletion'), accessToken, z.undefined(), {
        method: 'POST',
        body: { trees },
      }),

    startAdminTreeDeletion: (accessToken, treeId, confirm) =>
      call(
        `/api/admin/trees/${encodeURIComponent(treeId)}/deletions`,
        accessToken,
        clearJobSchema,
        { method: 'POST', body: { confirm } },
      ),
  }
}
